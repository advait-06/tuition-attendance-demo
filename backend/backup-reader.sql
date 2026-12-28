-- Apply once as the owner of the dedicated preview database, after migrations.
CREATE ROLE tuition_backup LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA tuition TO tuition_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA tuition TO tuition_backup;
GRANT SELECT ON public.schema_migrations TO tuition_backup;
DO $$
DECLARE t text;
BEGIN
 FOR t IN SELECT relname FROM pg_class WHERE relnamespace='tuition'::regnamespace AND relkind='r' AND relrowsecurity LOOP
  EXECUTE format('CREATE POLICY backup_reader ON tuition.%I FOR SELECT TO tuition_backup USING (current_user = %L)',t,'tuition_backup');
 END LOOP;
END $$;
