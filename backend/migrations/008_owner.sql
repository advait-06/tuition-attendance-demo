-- On RDS the owner running SECURITY DEFINER functions is subject to FORCE RLS.
-- Grant only the migration owner, never the API role, access inside those functions.
DO $$
DECLARE t text;
BEGIN
 IF current_user='tuition_api' THEN RAISE insufficient_privilege; END IF;
 FOREACH t IN ARRAY ARRAY['students','institute_settings','attendance_records',
 'attendance_events','planned_absences','face_templates','kiosk_devices',
 'audit_logs','migration_batches','migration_items','invitations'] LOOP
   EXECUTE format('CREATE POLICY owner_operations ON tuition.%I TO %I USING (true) WITH CHECK (true)',t,current_user);
 END LOOP;
END $$;
