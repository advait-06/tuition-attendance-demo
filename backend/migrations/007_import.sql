SET LOCAL search_path=tuition,pg_catalog;
ALTER TABLE migration_batches ADD COLUMN report jsonb, ADD COLUMN imported_by uuid,
 ADD FOREIGN KEY (institute_id,imported_by) REFERENCES memberships;
ALTER TABLE migration_items ADD COLUMN source_digest text;
CREATE POLICY import_batches_admin ON migration_batches AS RESTRICTIVE TO tuition_api
 USING(current_role_name()='admin') WITH CHECK(current_role_name()='admin');
CREATE POLICY import_items_admin ON migration_items AS RESTRICTIVE TO tuition_api
 USING(current_role_name()='admin') WITH CHECK(current_role_name()='admin');
GRANT SELECT,INSERT ON migration_batches,migration_items TO tuition_api;
