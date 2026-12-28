// One-time operator setup, run locally from backend. Receive the Neon owner
// connection on stdin only. Never persist the owner connection or log secrets.
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Pool, escapeLiteral } from "pg";
import { spawnSync } from "node:child_process";
import { migrate } from "./dist/src/schema.js";
import { connection, runtimePool } from "./dist/src/neon.js";
import { privateFile } from "./backup.mjs";
process.umask(0o077);
const [task, folder, environment = "preview"] = process.argv.slice(2);
if (
  !["preview", "production"].includes(environment) ||
  !["init", "verify", "publish"].includes(task)
)
  throw Error("Check environment and action");
const prod = environment === "production";
const staffMode = prod ? "totp-production" : "totp";
const file = join(folder, environment + ".json"),
  reader = join(folder, "reader.json");
const random = () => randomBytes(32).toString("hex");
async function run() {
  if (task === "init") {
    const url = new URL(readFileSync(0, "utf8").trim());
    url.hostname = url.hostname.replace("-pooler.", ".");
    if (
      url.username !== "tuition_owner" ||
      url.pathname !== "/tuition" ||
      !url.password
    )
      throw Error();
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (!existsSync(file)) {
      const config = {
        NEON_HOST: url.hostname,
        NEON_DATABASE: "tuition",
        NEON_API_PASSWORD: random(),
        FACE_KEY: random(),
        PREVIEW_KEY: random(),
        MFA_KEY: random(),
        STAFF_MODE: staffMode,
      };
      writeFileSync(file, JSON.stringify(config), { flag: "wx", mode: 0o600 });
    }
    const config = JSON.parse(privateFile(file));
    if (config.STAFF_MODE !== staffMode || config.NEON_HOST !== url.hostname)
      throw Error();
    if (!existsSync(reader) && existsSync(join(folder, "archive.backup-key")))
      throw Error("Missing reader configuration");
    if (!existsSync(reader))
      writeFileSync(
        reader,
        JSON.stringify({ host: url.hostname, password: random() }),
        { flag: "wx", mode: 0o600 },
      );
    const read = JSON.parse(privateFile(reader));
    if (read.host !== url.hostname) throw Error();
    const options = {
      ...connection(config),
      user: "tuition_owner",
      password: decodeURIComponent(url.password),
    };
    const pool = new Pool(options);
    try {
      const current = (
        await pool.query(
          "SELECT to_regnamespace('tuition') IS NOT NULL AS present, to_regclass('tuition.deployment') IS NOT NULL AS production",
        )
      ).rows[0];
      if (prod && current.present && !current.production)
        throw Error("Refusing unbound database");
      if (!prod && (current.production || !current.present))
        throw Error("Wrong preview database");
      await migrate(new Pool(options), config.NEON_API_PASSWORD);
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        if (prod) {
          await c.query(
            "CREATE TABLE IF NOT EXISTS tuition.deployment(origin text PRIMARY KEY)",
          );
          await c.query(
            "INSERT INTO tuition.deployment VALUES ('https://tuition-attendance-demo.amplify.app') ON CONFLICT DO NOTHING",
          );
          await c.query("GRANT SELECT ON tuition.deployment TO tuition_api");
        }
        if (
          !(
            await c.query(
              "SELECT 1 FROM pg_roles WHERE rolname='tuition_backup'",
            )
          ).rowCount
        )
          await c.query(readFileSync("backup-reader.sql", "utf8"));
        for (const [role, password] of [
          ["tuition_api", config.NEON_API_PASSWORD],
          ["tuition_backup", read.password],
        ]) {
          if (!/^[a-f0-9]{64}$/.test(password)) throw Error();
          await c.query(
            "ALTER ROLE " + role + " PASSWORD " + escapeLiteral(password),
          );
        }
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      } finally {
        c.release();
      }
    } finally {
      await pool.end();
    }
    if (!existsSync(join(folder, "archive.backup-key")))
      writeFileSync(join(folder, "archive.backup-key"), randomBytes(32), {
        flag: "wx",
        mode: 0o600,
      });
  }
  const config = JSON.parse(privateFile(file));
  if (config.STAFF_MODE !== staffMode) throw Error("Wrong mode");
  Object.assign(process.env, config);
  const db = await runtimePool();
  try {
    if (
      prod &&
      (
        await db.query("SELECT 1 FROM tuition.deployment WHERE origin=$1", [
          "https://tuition-attendance-demo.amplify.app",
        ])
      ).rowCount !== 1
    )
      throw Error("Invalid production binding");
    await db.query("SELECT subject FROM tuition.staff_auth LIMIT 0");
    console.log("Restricted runtime and schema verified");
  } finally {
    await db.end();
  }
  if (task === "publish") {
    const base = ["amplifygen3"],
      target = [
        "--app",
        "tuition-attendance-demo",
        "--env",
        environment,
        "--region",
        "eu-north-1",
      ];
    const state = spawnSync("aws", [...base, "env", "get", ...target], {
      encoding: "utf8",
    });
    if (
      state.status !== 0 ||
      !(
        prod
          ? /^\s*Git branches:\s+main\s*$/m
          : /^\s*Git branches:\s+phase-9d-preview\s*$/m
      ).test(state.stdout) ||
      !/Deploy on PR:\s+Disabled/.test(state.stdout) ||
      !/Deploy on fork PR:\s+Disabled/.test(state.stdout)
    )
      throw Error("Unsafe branch");
    for (const key of [
      "NEON_HOST",
      "NEON_DATABASE",
      "NEON_API_PASSWORD",
      "MFA_KEY",
      "FACE_KEY",
      "PREVIEW_KEY",
      "STAFF_MODE",
    ]) {
      if (!config[key]) throw Error();
      const result = spawnSync(
        "aws",
        [...base, "var", "set", key, "--secret", ...target],
        { input: config[key] + "\n", encoding: "utf8" },
      );
      if (result.status !== 0) throw Error("Setting " + key);
      console.log("Configured", key);
    }
  }
}
run().catch((e) => {
  console.error("Setup stopped", e.code || e.name);
  process.exitCode = 1;
});
