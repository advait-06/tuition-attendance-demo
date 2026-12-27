REVOKE SELECT,UPDATE,INSERT ON tuition.kiosk_devices FROM tuition_api;
GRANT SELECT(id,label,revoked_at,credential_expires),
 INSERT(institute_id,id,label,pairing_hash,pairing_expires),
 UPDATE(revoked_at,credential_hash,pairing_hash) ON tuition.kiosk_devices TO tuition_api;
CREATE POLICY settings_create ON tuition.institute_settings AS RESTRICTIVE FOR INSERT TO tuition_api
 WITH CHECK (tuition.current_role_name()='admin');
CREATE INDEX plans_by_student ON tuition.planned_absences(institute_id,student_id,start_date,end_date);
CREATE INDEX membership_lookup ON tuition.memberships(user_id,institute_id) WHERE active;
