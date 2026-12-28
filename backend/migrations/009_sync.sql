-- One opaque marker per institute, updated atomically with each audited write.
-- No API grants on the table. Avoid locking the institute row used by kiosks.
CREATE TABLE tuition.sync_markers (
 institute_id uuid PRIMARY KEY REFERENCES tuition.institutes ON DELETE CASCADE,
 marker uuid NOT NULL
);
CREATE FUNCTION tuition.mark_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,tuition,pg_temp AS $$
BEGIN
 INSERT INTO tuition.sync_markers VALUES (NEW.institute_id,gen_random_uuid())
 ON CONFLICT (institute_id) DO UPDATE SET marker=excluded.marker;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tuition.mark_changed() FROM PUBLIC;
CREATE TRIGGER mark_changed AFTER INSERT ON tuition.audit_logs
 FOR EACH ROW EXECUTE FUNCTION tuition.mark_changed();

CREATE FUNCTION tuition.sync_key() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,tuition,pg_temp AS $$
 SELECT coalesce(m.marker::text,'initial') || '/' ||
   (now() AT TIME ZONE coalesce(s.timezone,'Asia/Kolkata'))::date::text
 FROM tuition.institutes i
 LEFT JOIN tuition.sync_markers m ON m.institute_id=i.id
 LEFT JOIN tuition.institute_settings s ON s.institute_id=i.id
 WHERE i.id=nullif(current_setting('app.institute',true),'')::uuid
 AND i.active AND tuition.current_role_name() IN ('teacher','admin')
$$;
REVOKE ALL ON FUNCTION tuition.sync_key() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tuition.sync_key() TO tuition_api;

-- Single lookup for the recurring kiosk check. Keep older functions for rollback.
CREATE FUNCTION tuition.kiosk_status(device_hash text)
RETURNS TABLE(id uuid,label text,ready boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,tuition,pg_temp AS $$
 SELECT d.id,d.label,coalesce(s.face_matching_enabled,false)
 FROM tuition.kiosk_devices d JOIN tuition.institutes i ON i.id=d.institute_id
 LEFT JOIN tuition.institute_settings s ON s.institute_id=d.institute_id
 WHERE d.credential_hash=device_hash AND d.credential_expires>now()
 AND d.revoked_at IS NULL AND i.active
$$;
REVOKE ALL ON FUNCTION tuition.kiosk_status(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tuition.kiosk_status(text) TO tuition_api;
