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
const [task, folder] = process.argv.slice(2);
const file = join(folder, "preview.json"),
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
        STAFF_MODE: "totp",
      };
      writeFileSync(file, JSON.stringify(config), { flag: "wx", mode: 0o600 });
    }
    const config = JSON.parse(privateFile(file));
    if (config.NEON_HOST !== url.hostname) throw Error();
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
      if (
        !(
          await pool.query(
            "SELECT to_regnamespace('tuition') IS NOT NULL AND EXISTS(SELECT 1 FROM pg_roles WHERE rolname='tuition_api') AS expected",
          )
        ).rows[0].expected
      )
        throw Error();
      await migrate(new Pool(options), config.NEON_API_PASSWORD);
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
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
  Object.assign(process.env, config);
  const db = await runtimePool();
  try {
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
        "preview",
        "--region",
        "eu-north-1",
      ];
    const state = spawnSync("aws", [...base, "env", "get", ...target], {
      encoding: "utf8",
    });
    if (
      state.status !== 0 ||
      !/^\s*Git branches:\s+phase-9d-preview\s*$/m.test(state.stdout) ||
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
