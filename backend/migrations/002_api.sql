SET LOCAL search_path=tuition,pg_catalog;
ALTER TABLE attendance_records ADD COLUMN correction_reason text;
ALTER TABLE kiosk_devices ADD COLUMN pairing_hash text UNIQUE,
 ADD COLUMN pairing_expires timestamptz, ADD COLUMN credential_hash text UNIQUE,
 ADD COLUMN credential_expires timestamptz;
CREATE TABLE invitations (
 institute_id uuid REFERENCES institutes, id uuid DEFAULT gen_random_uuid(),
 email text NOT NULL, digest text NOT NULL UNIQUE, expires timestamptz NOT NULL,
 PRIMARY KEY(institute_id,id)
);
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_only ON invitations TO tuition_api USING (
 institute_id=nullif(current_setting('app.institute',true),'')::uuid
 AND current_role_name()='admin');
GRANT INSERT ON invitations TO tuition_api;
CREATE POLICY devices_admin ON kiosk_devices AS RESTRICTIVE TO tuition_api
 USING (current_role_name()='admin');
GRANT SELECT,INSERT,UPDATE ON kiosk_devices TO tuition_api;
CREATE POLICY settings_admin ON institute_settings AS RESTRICTIVE FOR UPDATE TO tuition_api
 USING (current_role_name()='admin');
CREATE POLICY students_admin ON students AS RESTRICTIVE FOR UPDATE TO tuition_api
 USING (current_role_name()='admin');
CREATE POLICY students_create ON students AS RESTRICTIVE FOR INSERT TO tuition_api
 WITH CHECK (current_role_name()='admin');

CREATE FUNCTION directory(subject text) RETURNS TABLE(institute_id uuid,name text,user_id uuid,display_name text,role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,tuition,pg_temp AS $$
 SELECT i.id,i.name,u.id,u.display_name,m.role FROM users u JOIN memberships m ON m.user_id=u.id
 JOIN institutes i ON m.institute_id=i.id WHERE u.cognito_sub=subject AND m.active AND i.active
$$;
CREATE FUNCTION accept_invitation(subject text, verified_email text, invitation_hash text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,tuition,pg_temp AS $$
DECLARE tenant uuid; person uuid;
BEGIN
 DELETE FROM invitations WHERE digest=invitation_hash AND email=verified_email AND expires>now()
 AND institute_id IN (SELECT id FROM institutes WHERE active) RETURNING institute_id INTO tenant;
 IF tenant IS NULL THEN RETURN NULL; END IF;
 INSERT INTO users(cognito_sub,display_name) VALUES(subject,verified_email)
 ON CONFLICT(cognito_sub) DO NOTHING;
 SELECT id INTO person FROM users WHERE cognito_sub=subject;
 INSERT INTO memberships VALUES(tenant,person,'teacher',true);
 INSERT INTO audit_logs(institute_id,actor_id,action) VALUES(tenant,person,'invite.accept');
 RETURN tenant;
END $$;
CREATE FUNCTION pair_device(pair_hash text,device_hash text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,tuition,pg_temp AS $$
 UPDATE kiosk_devices SET pairing_hash=NULL,credential_hash=device_hash,credential_expires=now()+interval '12 hours'
 WHERE pairing_hash=pair_hash AND pairing_expires>now() AND revoked_at IS NULL
 AND institute_id IN (SELECT id FROM institutes WHERE active) RETURNING id
$$;
CREATE FUNCTION device_info(device_hash text) RETURNS TABLE(id uuid,label text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,tuition,pg_temp AS $$
 SELECT d.id,d.label FROM kiosk_devices d JOIN institutes i ON d.institute_id=i.id
 WHERE i.active AND d.credential_hash=device_hash AND d.credential_expires>now() AND d.revoked_at IS NULL
$$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA tuition FROM PUBLIC;
GRANT EXECUTE ON FUNCTION directory(text),accept_invitation(text,text,text),pair_device(text,text),device_info(text) TO tuition_api;
