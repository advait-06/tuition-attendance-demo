import { randomUUID, randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import { enrollment } from "./staff.js";
const email = z.email().max(254).toLowerCase(),
  id = z.uuid();
const action = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("list") }),
  z.strictObject({ op: z.literal("invite") }),
  z.strictObject({ op: z.literal("approve"), id, email }),
  z.strictObject({
    op: z.literal("teacher"),
    id,
    email,
    name: z.string().trim().min(1).max(100),
  }),
  z.strictObject({ op: z.literal("reset"), id, email }),
  z.strictObject({ op: z.literal("access"), id, email, enable: z.boolean() }),
]);
export async function manage(db, key, body) {
  const b = action.parse(body);
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    if (b.op === "list") {
      const schools = (
        await c.query(
          "SELECT id,name,active FROM tuition.institutes ORDER BY name",
        )
      ).rows;
      const staff = (
        await c.query(
          `SELECT m.institute_id AS school,u.display_name AS name,a.email,m.role,m.active,a.active AS enabled,a.activate_until IS NULL AS ready,a.activate_until AS deadline FROM tuition.memberships m JOIN tuition.users u ON u.id=m.user_id JOIN tuition.staff_auth a ON a.subject::text=u.cognito_sub ORDER BY m.role,a.email`,
        )
      ).rows;
      const requests = (
        await c.query(
          "SELECT id,institute,administrator,email,expires FROM tuition.setup_requests WHERE expires>now() ORDER BY expires DESC",
        )
      ).rows;
      await c.query("COMMIT");
      return { schools, staff, requests };
    }
    let code;
    if (b.op === "invite") {
      code = randomBytes(32).toString("base64url");
      await c.query(
        "INSERT INTO tuition.setup_requests(digest,expires) VALUES($1,now()+interval '7 days')",
        [createHash("sha256").update(code).digest("hex")],
      );
    } else if (b.op === "approve" || b.op === "teacher") {
      let school = b.id,
        person = b.name,
        role = "teacher";
      if (b.op === "approve") {
        const r = (
          await c.query(
            "DELETE FROM tuition.setup_requests WHERE id=$1 AND email=$2 AND submitted IS NOT NULL AND expires>now() RETURNING institute,administrator",
            [b.id, b.email],
          )
        ).rows[0];
        if (!r) throw Error();
        school = randomUUID();
        person = r.administrator;
        role = "admin";
        await c.query("INSERT INTO tuition.institutes(id,name) VALUES($1,$2)", [
          school,
          r.institute,
        ]);
        await c.query(
          "INSERT INTO tuition.institute_settings(institute_id) VALUES($1)",
          [school],
        );
      } else if (
        !(
          await c.query(
            "SELECT 1 FROM tuition.institutes WHERE id=$1 AND active",
            [school],
          )
        ).rowCount
      )
        throw Error();
      const subject = randomUUID(),
        user = randomUUID(),
        data = enrollment(subject, key);
      await c.query(
        "INSERT INTO tuition.staff_auth(subject,email,enrolled_secret,activation,activate_until) VALUES($1,$2,$3,$4,now()+interval '24 hours')",
        [subject, b.email, data.sealed, data.activationHash],
      );
      await c.query("INSERT INTO tuition.users VALUES($1,$2,$3)", [
        user,
        subject,
        person,
      ]);
      await c.query("INSERT INTO tuition.memberships VALUES($1,$2,$3,true)", [
        school,
        user,
        role,
      ]);
      code = data.activation;
    } else {
      const a = (
        await c.query(
          "SELECT a.subject,m.user_id,m.role,m.active,a.active AS enabled FROM tuition.staff_auth a JOIN tuition.users u ON u.cognito_sub=a.subject::text JOIN tuition.memberships m ON m.user_id=u.id WHERE m.institute_id=$1 AND a.email=$2 FOR UPDATE OF a,m",
          [b.id, b.email],
        )
      ).rows[0];
      if (!a || !a.enabled) throw Error();
      if (b.op === "reset") {
        if (!a.active) throw Error();
        const data = enrollment(a.subject, key);
        await c.query(
          "UPDATE tuition.staff_auth SET password_hash=NULL,salt=NULL,activation=$2,activate_until=now()+interval '24 hours',attempts=0 WHERE subject=$1",
          [a.subject, data.activationHash],
        );
        code = data.activation;
      } else {
        if (a.role !== "teacher") throw Error();
        await c.query(
          "UPDATE tuition.memberships SET active=$3 WHERE institute_id=$1 AND user_id=$2",
          [b.id, a.user_id, b.enable],
        );
      }
      if (b.op === "reset" || !b.enable)
        await c.query("DELETE FROM tuition.staff_sessions WHERE subject=$1", [
          a.subject,
        ]);
    }
    await c.query("COMMIT");
    return { code };
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
