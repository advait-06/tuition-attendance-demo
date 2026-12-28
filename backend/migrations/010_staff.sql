-- Global staff credentials. Only the operator enrolls verified identities.
-- Tenant permissions still come from directory() and per-transaction RLS.
CREATE TABLE tuition.staff_auth (
 subject uuid PRIMARY KEY, email text UNIQUE NOT NULL CHECK(email=lower(email)),
 enrolled_secret bytea NOT NULL, activation text, activate_until timestamptz,
 password_hash bytea, salt bytea, last_step bigint NOT NULL DEFAULT -1,
 active boolean NOT NULL DEFAULT true, attempts int NOT NULL DEFAULT 0,
 window_start timestamptz NOT NULL DEFAULT now(),
 CHECK ((password_hash IS NOT NULL AND salt IS NOT NULL AND activation IS NULL)
 OR (password_hash IS NULL AND activation IS NOT NULL AND activate_until IS NOT NULL))
);
CREATE TABLE tuition.staff_sessions (
 digest text PRIMARY KEY, subject uuid NOT NULL REFERENCES tuition.staff_auth ON DELETE CASCADE,
 expires timestamptz NOT NULL
);
CREATE INDEX session_expiry ON tuition.staff_sessions(expires);
GRANT SELECT ON tuition.staff_auth, tuition.staff_sessions TO tuition_api;
GRANT UPDATE(attempts,window_start,password_hash,salt,activation,activate_until,last_step)
 ON tuition.staff_auth TO tuition_api;
GRANT INSERT,DELETE ON tuition.staff_sessions TO tuition_api;
