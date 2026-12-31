import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Pool, escapeLiteral } from "pg";
import { privateFile } from "./backup.mjs";
import { connection } from "./dist/src/neon.js";
import { consolePassword, verifier } from "./dist/src/online-owner.js";
import { z } from "zod";
process.umask(0o077);
async function provision() {
  const [env, dir, email, file] = process.argv.slice(2);
  z.email().parse(email);
  if (!["preview", "production"].includes(env)) throw Error();
  const cfg = JSON.parse(privateFile(dir + "/" + env + ".json"));
  const uri = new URL(readFileSync(0, "utf8").trim());
  if (
    !uri.password ||
    uri.hostname.replace("-pooler.", ".") !== cfg.NEON_HOST ||
    uri.username !== "tuition_owner" ||
    uri.pathname != "/tuition" ||
    cfg.STAFF_MODE !== (env === "production" ? "totp-production" : "totp")
  )
    throw Error();
  const options = connection(cfg);
  const owner = new Pool({
    ...options,
    user: "tuition_owner",
    password: decodeURIComponent(uri.password),
  });
  const password = consolePassword(Buffer.from(cfg.MFA_KEY, "hex"));
  if (!existsSync(file))
    writeFileSync(file, randomBytes(32).toString("base64url") + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  const pass = privateFile(file).toString().trim();
  if (!/^[\w-]{43}$/.test(pass)) throw Error();
  const c = await owner.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL lock_timeout='3s'");
    await c.query(readFileSync("owner-role.sql", "utf8"));
    await c.query(
      "ALTER ROLE tuition_console PASSWORD " + escapeLiteral(password),
    );
    await c.query("INSERT INTO console_private.login(verifier) VALUES($1)", [
      verifier(email, pass),
    ]);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
    await owner.end();
  }
  const db = new Pool({ ...options, user: "tuition_console", password });
  try {
    const check = await db.query(
      "SELECT NOT has_table_privilege(current_user,'tuition.students','SELECT') AND NOT has_column_privilege(current_user,'tuition.staff_auth','password_hash','SELECT') AND NOT has_table_privilege(current_user,'tuition.attendance_records','UPDATE') AS safe FROM console_private.login WHERE verifier=$1",
      [verifier(email, pass)],
    );
    if (!check.rows[0]?.safe) throw Error();
    console.log("Console verified");
  } finally {
    await db.end();
  }
}
provision().catch((e) => {
  console.error("Provision failed", String(e.code || "check").slice(0, 8));
  process.exitCode = 1;
});
