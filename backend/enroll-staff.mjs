// Owner-operated enrollment. Verify mailbox ownership and identity before issuing.
// Owner connection on stdin only. Secrets go into distinct operator-only files.
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { z } from "zod";
import { privateFile } from "./backup.mjs";
import { connection } from "./dist/src/neon.js";
import { enrollment } from "./dist/src/staff.js";
process.umask(0o077);
async function issue() {
  let [folder, action, mail, school, displayName] = process.argv.slice(2);
  const email =
    action === "invite" ? "" : z.email().max(254).parse(mail).toLowerCase();
  const env = process.env.CLASSROOM_ENV || "preview";
  if (!["production", "preview"].includes(env)) throw Error();
  const config = JSON.parse(privateFile(join(folder, env + ".json")));
  if (config.STAFF_MODE !== (env === "production" ? "totp-production" : "totp"))
    throw Error();
  const url = new URL(readFileSync(0, "utf8").trim());
  if (
    url.hostname.replace("-pooler.", ".") !== config.NEON_HOST ||
    url.username !== "tuition_owner" ||
    url.pathname !== "/tuition" ||
    !url.password
  )
    throw Error();
  const pool = new Pool({
    ...connection(config),
    user: "tuition_owner",
    password: decodeURIComponent(url.password),
  });
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    if (action === "invite") {
      const code = randomBytes(32).toString("base64url"),
        id = randomUUID();
      await c.query(
        "INSERT INTO tuition.setup_requests(id,digest,expires) VALUES($1,$2,now()+interval '7 days')",
        [id, createHash("sha256").update(code).digest("hex")],
      );
      writeFileSync(join(folder, "setup-" + id + ".txt"), code, {
        mode: 0o600,
        flag: "wx",
      });
      await c.query("COMMIT");
      console.log("Request ID", id);
      return;
    }
    if (action === "approve") {
      const request = (
        await c.query(
          "DELETE FROM tuition.setup_requests WHERE id=$1 AND email=$2 AND submitted IS NOT NULL AND expires>now() RETURNING institute,administrator",
          [z.uuid().parse(school), email],
        )
      ).rows[0];
      if (!request) throw Error();
      school = request.institute;
      displayName = request.administrator;
      action = "admin";
    }
    const prior = (
      await c.query(
        "SELECT subject FROM tuition.staff_auth WHERE email=$1 FOR UPDATE",
        [email],
      )
    ).rows[0];
    const subject = prior?.subject || randomUUID();
    if (action === "suspend" && prior) {
      await c.query(
        "UPDATE tuition.staff_auth SET active=false WHERE subject=$1",
        [subject],
      );
      await c.query("DELETE FROM tuition.staff_sessions WHERE subject=$1", [
        subject,
      ]);
      await c.query("COMMIT");
      return;
    }
    if (
      !["admin", "teacher", "reset"].includes(action) ||
      Boolean(prior) !== (action === "reset")
    )
      throw Error();
    const data = enrollment(subject, Buffer.from(config.MFA_KEY, "hex"));
    if (prior) {
      await c.query("DELETE FROM tuition.staff_sessions WHERE subject=$1", [
        subject,
      ]);
      await c.query(
        "UPDATE tuition.staff_auth SET active=true,enrolled_secret=$2,activation=$3,activate_until=now()+interval '24 hours',password_hash=NULL,salt=NULL,last_step=-1,attempts=0 WHERE subject=$1",
        [subject, data.sealed, data.activationHash],
      );
    } else {
      await c.query(
        "INSERT INTO tuition.staff_auth(subject,email,enrolled_secret,activation,activate_until) VALUES($1,$2,$3,$4,now()+interval '24 hours')",
        [subject, email, data.sealed, data.activationHash],
      );
      if (action === "admin") {
        const institute = z.string().trim().min(1).max(100).parse(school);
        const id = randomUUID(),
          user = randomUUID();
        await c.query("INSERT INTO tuition.users VALUES($1,$2,$3)", [
          user,
          subject,
          z
            .string()
            .trim()
            .min(1)
            .max(100)
            .parse(displayName || email),
        ]);
        await c.query("INSERT INTO tuition.institutes(id,name) VALUES($1,$2)", [
          id,
          institute,
        ]);
        await c.query(
          "INSERT INTO tuition.memberships VALUES($1,$2,'admin',true)",
          [id, user],
        );
        await c.query(
          "INSERT INTO tuition.institute_settings(institute_id) VALUES($1)",
          [id],
        );
      }
    }
    const dest = join(folder, "enroll-" + randomUUID());
    mkdirSync(dest, { mode: 0o700 });
    writeFileSync(join(dest, "activation.txt"), data.activation, {
      flag: "wx",
      mode: 0o600,
    });
    writeFileSync(join(dest, "authenticator.txt"), data.base32, {
      flag: "wx",
      mode: 0o600,
    });
    await c.query("COMMIT");
    console.log("Issued to private directory", dest);
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
    await pool.end();
  }
}
issue().catch(() => {
  console.error("Enrollment failed. Verify operator access and account state.");
  process.exitCode = 1;
});
