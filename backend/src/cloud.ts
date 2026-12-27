import {
  SecretsManagerClient,
  GetSecretValueCommand,
} from "@aws-sdk/client-secrets-manager";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { z } from "zod";

const client = new SecretsManagerClient({ maxAttempts: 2 });
export function required(name: string) {
  const value = process.env[name];
  if (!value) throw Error("Missing configuration " + name);
  return value;
}
export async function secret(name: string) {
  const result = await client.send(
    new GetSecretValueCommand({ SecretId: required(name) }),
  );
  if (!result.SecretString) throw Error("Empty secret");
  return result.SecretString;
}
export async function credentials(admin = false) {
  const raw = await secret(admin ? "OWNER_SECRET" : "RUNTIME_SECRET");
  return z
    .object({
      username: z.literal(admin ? "tuition_owner" : "tuition_api"),
      password: z.string().min(20),
    })
    .parse(JSON.parse(raw));
}
export async function database(admin = false) {
  const auth = await credentials(admin);
  const pool = new Pool({
    host: required("DB_HOST"),
    port: 5432,
    database: "tuition",
    user: auth.username,
    password: auth.password,
    ssl: {
      rejectUnauthorized: true,
      ...(process.env.USE_PROXY === "yes"
        ? {}
        : { ca: readFileSync("ap-south-1-bundle.pem", "utf8") }),
    },
    max: 1,
    connectionTimeoutMillis: 4500,
    idleTimeoutMillis: 30000,
    allowExitOnIdle: true,
  });
  pool.on("error", () => console.error("Idle database connection closed"));
  return pool;
}
