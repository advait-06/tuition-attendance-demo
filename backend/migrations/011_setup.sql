-- A setup request conveys no rights. Only the operator can enroll an account.
CREATE TABLE tuition.setup_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 digest text UNIQUE NOT NULL CHECK(length(digest)=64),
 expires timestamptz NOT NULL,
 submitted timestamptz,
 institute varchar(100), administrator varchar(100), email varchar(254),
 students integer CHECK(students BETWEEN 1 AND 1000000),
 hours numeric CHECK(hours>0 AND hours<=24), kiosks integer CHECK(kiosks BETWEEN 0 AND 10000)
);
REVOKE ALL ON tuition.setup_requests FROM PUBLIC,tuition_api;
CREATE FUNCTION tuition.submit_setup(ticket text,school text,person text,mail text,pupils int,duration numeric,devices int)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,tuition,pg_temp AS $$
BEGIN
 UPDATE tuition.setup_requests SET submitted=now(),institute=school,
 administrator=person,email=mail,students=pupils,hours=duration,kiosks=devices
 WHERE digest=ticket AND expires>now() AND submitted IS NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION tuition.submit_setup(text,text,text,text,int,numeric,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tuition.submit_setup(text,text,text,text,int,numeric,int) TO tuition_api;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='tuition_backup') THEN
  GRANT SELECT ON tuition.setup_requests TO tuition_backup;
 END IF;
END $$;
