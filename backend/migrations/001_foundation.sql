CREATE SCHEMA tuition;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA tuition TO tuition_api;
SET LOCAL search_path = tuition, pg_catalog;

CREATE TABLE institutes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (btrim(name) <> ''),
 active boolean NOT NULL DEFAULT true
);
CREATE TABLE users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 cognito_sub text NOT NULL UNIQUE,
 display_name text NOT NULL
);
CREATE TABLE memberships (
 institute_id uuid REFERENCES institutes NOT NULL,
 user_id uuid REFERENCES users NOT NULL,
 role text NOT NULL CHECK (role IN ('admin','teacher')),
 active boolean NOT NULL DEFAULT true,
 PRIMARY KEY(institute_id,user_id)
);
-- The local migration owner alone manages directory tables. Never grant the
-- runtime role direct directory access or permission to modify memberships.
CREATE FUNCTION current_role_name() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tuition, pg_temp AS $$
 SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id
 JOIN institutes i ON i.id=m.institute_id
 WHERE i.active AND m.active AND u.cognito_sub=current_setting('app.subject',true)
 AND m.institute_id=nullif(current_setting('app.institute',true),'')::uuid
$$;
REVOKE ALL ON FUNCTION current_role_name() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_role_name() TO tuition_api;

CREATE TABLE institute_settings (
 institute_id uuid PRIMARY KEY REFERENCES institutes,
 timezone text NOT NULL DEFAULT 'Asia/Kolkata',
 late_after time NOT NULL DEFAULT '16:15',
 checkout_required boolean NOT NULL DEFAULT false,
 absence_threshold integer NOT NULL DEFAULT 3 CHECK(absence_threshold>0),
 class_days integer[] NOT NULL DEFAULT '{1,2,3,4,5,6}'
 CHECK(class_days <@ ARRAY[0,1,2,3,4,5,6]),
 contact_name text, contact_email text, face_matching_enabled boolean DEFAULT false NOT NULL
);
CREATE TABLE students (
 institute_id uuid REFERENCES institutes,
 id uuid DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (btrim(name)<>''),
 class_name text NOT NULL, roll_number text,
 guardian_name text, guardian_phone text,
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz, version integer NOT NULL DEFAULT 1,
 PRIMARY KEY(institute_id,id), CHECK(deleted_at IS NULL OR NOT active)
);
CREATE TABLE attendance_records (
 institute_id uuid, id uuid DEFAULT gen_random_uuid(), student_id uuid NOT NULL,
 attendance_date date NOT NULL, class_snapshot text NOT NULL,
 status text NOT NULL CHECK(status IN ('Present','Late','Absent')),
 first_check_in timestamptz, last_check_out timestamptz,
 created_at timestamptz DEFAULT now() NOT NULL, updated_at timestamptz DEFAULT now() NOT NULL,
 PRIMARY KEY(institute_id,id),
 UNIQUE(institute_id,student_id,attendance_date),
 FOREIGN KEY(institute_id,student_id) REFERENCES students
);
CREATE INDEX attendance_by_date ON attendance_records(institute_id,attendance_date);
CREATE TABLE kiosk_devices (
 institute_id uuid REFERENCES institutes, id uuid DEFAULT gen_random_uuid(),
 label text NOT NULL, revoked_at timestamptz, PRIMARY KEY(institute_id,id)
);
CREATE TABLE attendance_events (
 institute_id uuid, id uuid DEFAULT gen_random_uuid(), record_id uuid NOT NULL,
 sequence_no integer NOT NULL CHECK(sequence_no>0),
 event_type text NOT NULL CHECK(event_type IN ('checkIn','checkOut')),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 method text NOT NULL CHECK(method IN ('camera','manual')),
 actor_id uuid, device_id uuid, legacy_actor text,
 idempotency_key uuid NOT NULL,
 PRIMARY KEY(institute_id,id), UNIQUE(institute_id,idempotency_key),
 UNIQUE(institute_id,record_id,sequence_no),
 CHECK(num_nonnulls(actor_id,device_id,legacy_actor)=1),
 FOREIGN KEY(institute_id,record_id) REFERENCES attendance_records,
 FOREIGN KEY(institute_id,actor_id) REFERENCES memberships,
 FOREIGN KEY(institute_id,device_id) REFERENCES kiosk_devices
);
CREATE TABLE planned_absences (
 institute_id uuid, id uuid DEFAULT gen_random_uuid(), student_id uuid NOT NULL,
 start_date date NOT NULL, end_date date NOT NULL, reason text,
 created_at timestamptz DEFAULT now() NOT NULL, CHECK(end_date>=start_date),
 PRIMARY KEY(institute_id,id), FOREIGN KEY(institute_id,student_id) REFERENCES students
);
CREATE TABLE face_templates (
 institute_id uuid, student_id uuid, encrypted_descriptor bytea NOT NULL,
 key_reference text NOT NULL, model_version text NOT NULL,
 consent_at timestamptz NOT NULL, consent_reference text NOT NULL,
 PRIMARY KEY(institute_id,student_id), FOREIGN KEY(institute_id,student_id) REFERENCES students
);
CREATE TABLE audit_logs (
 institute_id uuid REFERENCES institutes, id uuid DEFAULT gen_random_uuid(),
 action text NOT NULL, actor_id uuid, target_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(institute_id,id), FOREIGN KEY(institute_id,actor_id) REFERENCES memberships
);
CREATE TABLE migration_batches (
 institute_id uuid REFERENCES institutes, id uuid DEFAULT gen_random_uuid(),
 fingerprint text NOT NULL, created_at timestamptz DEFAULT now() NOT NULL,
 status text NOT NULL CHECK(status IN ('pending','completed','failed')),
 PRIMARY KEY(institute_id,id), UNIQUE(institute_id,fingerprint)
);
CREATE TABLE migration_items (
 institute_id uuid, batch_id uuid NOT NULL, source_namespace text NOT NULL,
 entity_type text NOT NULL, source_id text NOT NULL, target_id uuid NOT NULL,
 PRIMARY KEY(institute_id,source_namespace,entity_type,source_id),
 FOREIGN KEY(institute_id,batch_id) REFERENCES migration_batches
);

DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['students','institute_settings','attendance_records',
 'attendance_events','planned_absences','face_templates','kiosk_devices',
 'audit_logs','migration_batches','migration_items'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   -- WITH CHECK inherits USING. No subject, inactive membership or missing
   -- institute yields no visible rows. Grants below further restrict actions.
   EXECUTE format('CREATE POLICY isolated ON %I TO tuition_api USING (
     institute_id=nullif(current_setting(''app.institute'',true),'''')::uuid
     AND tuition.current_role_name() IS NOT NULL)',t);
 END LOOP;
END $$;
GRANT SELECT ON students,institute_settings,attendance_records,attendance_events,planned_absences TO tuition_api;
GRANT INSERT,UPDATE ON students,institute_settings,attendance_records,planned_absences TO tuition_api;
GRANT INSERT ON attendance_events,audit_logs TO tuition_api;
GRANT DELETE ON planned_absences TO tuition_api;
-- Sensitive device, import and template tables intentionally have no grants.
