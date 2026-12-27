CREATE FUNCTION tuition.camera_ready(device_hash text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,tuition,pg_temp AS $$
 SELECT EXISTS (
   SELECT FROM kiosk_devices d JOIN institutes i ON i.id=d.institute_id
   JOIN institute_settings s ON s.institute_id=i.id
   WHERE d.credential_hash=device_hash AND d.credential_expires>now()
     AND d.revoked_at IS NULL AND i.active AND s.face_matching_enabled
 )
$$;
REVOKE EXECUTE ON FUNCTION tuition.camera_ready(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tuition.camera_ready(text) TO tuition_api;
