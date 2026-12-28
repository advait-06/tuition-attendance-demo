// Local operator only. Never run in the website, a build or an automatic deploy.
import { Pool } from "pg";
import { connection, runtimePool } from "./dist/src/neon.js";
import { migrate } from "./dist/src/schema.js";
import { bootstrap } from "./dist/src/provision.js";
import { z } from "zod";
const [action, ...args] = process.argv.slice(2);
const base = connection(process.env);
if (action === "verify") {
  const pool = await runtimePool();
  try {
    await pool.query("SELECT * FROM tuition.directory($1) LIMIT 0", [""]);
    console.log("Runtime verified");
  } finally {
    await pool.end();
  }
} else {
  const owner = z
    .string()
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/)
    .parse(process.env.NEON_OWNER);
  const password = z.string().min(12).parse(process.env.NEON_OWNER_PASSWORD);
  if (
    owner === base.user ||
    password === base.password ||
    process.env.PREVIEW_DB_CONFIRM !== base.host
  )
    throw Error("Verify separate owner and target preview host");
  const pool = new Pool({ ...base, user: owner, password });
  if (action === "migrate") await migrate(pool, base.password);
  else if (action === "bootstrap") await bootstrap(pool, args);
  else throw Error("Expected migrate, verify or bootstrap");
}
