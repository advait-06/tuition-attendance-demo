SET LOCAL search_path=tuition,pg_catalog;
-- The device credential hash is set transaction-locally by the kiosk endpoint.
CREATE FUNCTION locked_device() RETURNS TABLE(tenant uuid,device uuid,label text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,tuition,pg_temp AS $$
 SELECT d.institute_id,d.id,d.label FROM kiosk_devices d JOIN institutes i ON i.id=d.institute_id
 WHERE d.credential_hash=current_setting('app.device',true) AND d.revoked_at IS NULL
 AND d.credential_expires>clock_timestamp() AND i.active FOR SHARE OF d,i
$$;
CREATE FUNCTION device_tenant() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,tuition,pg_temp AS $$
 SELECT d.institute_id FROM kiosk_devices d JOIN institutes i ON i.id=d.institute_id
 WHERE d.credential_hash=current_setting('app.device',true) AND d.revoked_at IS NULL
 AND d.credential_expires>now() AND i.active
$$;
CREATE POLICY camera_students ON students FOR SELECT TO tuition_api USING(institute_id=device_tenant() AND active);
CREATE POLICY camera_settings ON institute_settings FOR SELECT TO tuition_api USING(institute_id=device_tenant());
CREATE POLICY camera_records ON attendance_records TO tuition_api USING(institute_id=device_tenant());
CREATE POLICY camera_history ON attendance_events FOR SELECT TO tuition_api USING(institute_id=device_tenant());
CREATE POLICY camera_events ON attendance_events FOR INSERT TO tuition_api WITH CHECK(
 institute_id=device_tenant() AND method='camera' AND device_id IS NOT NULL);
ALTER TABLE audit_logs ADD COLUMN device_id uuid, ADD FOREIGN KEY(institute_id,device_id) REFERENCES kiosk_devices;
CREATE POLICY camera_audit ON audit_logs FOR INSERT TO tuition_api WITH CHECK(institute_id=device_tenant() AND device_id IS NOT NULL);
-- No direct runtime grants on the biometric table.
CREATE FUNCTION face_roster() RETURNS TABLE(student uuid,cipher bytea,model text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,tuition,pg_temp AS $$
 SELECT f.student_id,f.encrypted_descriptor,f.model_version FROM face_templates f
 JOIN students s ON s.institute_id=f.institute_id AND s.id=f.student_id
 JOIN institute_settings cfg ON cfg.institute_id=f.institute_id
 WHERE f.institute_id=nullif(current_setting('app.institute',true),'')::uuid
 AND (current_role_name() IS NOT NULL OR device_tenant()=f.institute_id)
 AND s.active AND cfg.face_matching_enabled
$$;
CREATE FUNCTION enrolled(sid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,tuition,pg_temp AS $$
 SELECT current_role_name()='admin' AND EXISTS(SELECT 1 FROM face_templates
 WHERE institute_id=nullif(current_setting('app.institute',true),'')::uuid AND student_id=sid)
$$;
CREATE FUNCTION set_template(sid uuid,cipher bytea,reference text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,tuition,pg_temp AS $$
DECLARE tenant uuid:=nullif(current_setting('app.institute',true),'')::uuid;
BEGIN
 IF current_role_name() IS DISTINCT FROM 'admin' THEN RAISE insufficient_privilege; END IF;
 DELETE FROM face_templates WHERE institute_id=tenant AND student_id=sid;
 IF cipher IS NOT NULL THEN
  INSERT INTO face_templates VALUES(tenant,sid,cipher,'local-v1','face-api-128-v1',clock_timestamp(),reference);
 END IF;
END $$;
-- Archiving revokes enrollment. Restoration never silently restores biometrics.
CREATE FUNCTION clear_inactive() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,tuition,pg_temp AS $$
BEGIN
 DELETE FROM face_templates WHERE institute_id=NEW.institute_id AND student_id=NEW.id;
 RETURN NEW;
END $$;
CREATE TRIGGER clear_inactive AFTER UPDATE OF active ON students FOR EACH ROW WHEN (NOT NEW.active)
 EXECUTE FUNCTION clear_inactive();
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA tuition FROM PUBLIC;
GRANT EXECUTE ON FUNCTION locked_device(),device_tenant(),face_roster(),enrolled(uuid),set_template(uuid,bytea,text) TO tuition_api;
