SET LOCAL lock_timeout = '3s';
ALTER TABLE tuition.institute_settings ADD COLUMN scheduled_exit time;
ALTER TABLE tuition.attendance_events ADD COLUMN corrected_at timestamptz;
CREATE POLICY admin_event_time ON tuition.attendance_events AS RESTRICTIVE
 FOR UPDATE TO tuition_api USING (tuition.current_role_name()='admin')
 WITH CHECK (tuition.current_role_name()='admin');
GRANT UPDATE(corrected_at) ON tuition.attendance_events TO tuition_api;
