import { Pool, type PoolConfig } from "pg";
import { z } from "zod";

// Direct endpoints only. Never accept connection strings that override TLS.
const database = z.object({
  NEON_HOST: z
    .string()
    .regex(/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/)
    .refine((host) => !host.includes("-pooler.")),
  NEON_DATABASE: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/),
  NEON_API_PASSWORD: z.string().min(32),
});
export function connection(env: NodeJS.ProcessEnv): PoolConfig {
  const config = database.parse(env);
  return {
    host: config.NEON_HOST,
    database: config.NEON_DATABASE,
    user: "tuition_api",
    password: config.NEON_API_PASSWORD,
    port: 5432,
    ssl: { rejectUnauthorized: true },
    enableChannelBinding: true,
    max: 2,
    connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 10000,
    allowExitOnIdle: true,
  };
}

export function configured(env: NodeJS.ProcessEnv) {
  const keys = z.string().regex(/^[a-f0-9]{64}$/i);
  return database
    .extend({
      FACE_KEY: keys,
      PREVIEW_KEY: keys,
      COGNITO_DOMAIN: z
        .string()
        .regex(
          /^https:\/\/[a-z0-9-]+\.auth\.(eu-north-1|ap-south-1)\.amazoncognito\.com$/,
        ),
      COGNITO_USER_POOL_ID: z
        .string()
        .regex(/^(eu-north-1|ap-south-1)_[A-Za-z0-9]+$/),
      COGNITO_CLIENT_ID: z.string().regex(/^[A-Za-z0-9]{6,128}$/),
    })
    .refine(
      (c) =>
        c.COGNITO_DOMAIN.includes(
          "." + c.COGNITO_USER_POOL_ID.split("_")[0] + ".",
        ) &&
        new Set([
          c.FACE_KEY.toLowerCase(),
          c.PREVIEW_KEY.toLowerCase(),
          c.NEON_API_PASSWORD.toLowerCase(),
        ]).size === 3,
    )
    .safeParse(env).success;
}

export async function runtimePool() {
  const db = new Pool(connection(process.env));
  db.on("error", () => console.error("Database connection closed"));
  try {
    const check = await db.query(`SELECT current_user='tuition_api'
      AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
      AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid)
      AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='tuition'::regnamespace
        AND relkind='r' AND (relowner=r.oid OR (relname IN ('students','attendance_records','attendance_events','face_templates','institute_settings','planned_absences') AND NOT (relrowsecurity AND relforcerowsecurity))))
      AND to_regprocedure('tuition.sync_key()') IS NOT NULL AS safe
      FROM pg_roles r WHERE rolname=current_user`);
    if (check.rows[0]?.safe !== true) throw Error("Runtime role unavailable");
    return db;
  } catch {
    await db.end();
    throw Error("Prototype database unavailable");
  }
}
