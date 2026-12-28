import { setupRoutes } from "./setup.js";
import { productionOrigin } from "./deployment.js";
import {
  randomBytes,
  createHash,
  createCipheriv,
  createDecipheriv,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { Secret, TOTP } from "otpauth";
import { z } from "zod";
import type { Pool } from "pg";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { staffPage, staffBrowser } from "./staff-page.js";
const random = () => randomBytes(32).toString("base64url");
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const hashPassword = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      salt,
      32,
      { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (e, v) => (e ? reject(e) : resolve(v)),
    ),
  );
const credentials = z.strictObject({
  email: z.email().max(254).toLowerCase(),
  password: z.string().min(15).max(128),
  code: z.string().regex(/^\d{6}$/),
  activation: z.string().max(43).default(""),
});
const name = "__Host-classroom";
function cookie(req: FastifyRequest) {
  return (
    req.headers.cookie?.match(
      /(?:^|;\s*)__Host-classroom=([\w-]{43})(?:;|$)/,
    )?.[1] || ""
  );
}
export function enrollment(subject: string, key: Buffer) {
  const secret = new Secret({ size: 20 }),
    activation = random(),
    iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(subject));
  const sealed = Buffer.concat([
    iv,
    cipher.update(Buffer.from(secret.base32)),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return {
    sealed,
    activation,
    activationHash: digest(activation),
    base32: secret.base32,
  };
}
export function staff(db: Pool, key: Buffer, origin: string) {
  async function session(token: string) {
    const row = (
      await db.query(
        "SELECT a.subject,a.email FROM tuition.staff_sessions s JOIN tuition.staff_auth a USING(subject) WHERE s.digest=$1 AND s.expires>now() AND a.active AND a.password_hash IS NOT NULL",
        [digest(token)],
      )
    ).rows[0];
    if (!row) throw Error("Sign in required");
    return row;
  }
  let hashing = false;
  async function verify(data: z.infer<typeof credentials>) {
    const c = await db.connect();
    try {
      await c.query("BEGIN");
      const a = (
        await c.query(
          `UPDATE tuition.staff_auth SET
     attempts=CASE WHEN window_start<=now()-interval '15 minutes' THEN 1 ELSE attempts+1 END,
     window_start=CASE WHEN window_start<=now()-interval '15 minutes' THEN now() ELSE window_start END
     WHERE email=$1 AND active AND (attempts<5 OR window_start<=now()-interval '15 minutes')
     RETURNING *,activate_until>now() AS pending`,
          [data.email],
        )
      ).rows[0];
      const salt = a?.salt || randomBytes(16);
      const derived = await hashPassword(data.password, salt);
      const valid =
        a &&
        (a.password_hash
          ? timingSafeEqual(derived, a.password_hash)
          : a.pending &&
            timingSafeEqual(
              Buffer.from(a.activation, "hex"),
              Buffer.from(digest(data.activation), "hex"),
            ));
      if (!valid) {
        await c.query("COMMIT");
        return;
      }
      const box = a.enrolled_secret;
      const dec = createDecipheriv("aes-256-gcm", key, box.subarray(0, 12));
      dec.setAAD(Buffer.from(a.subject));
      dec.setAuthTag(box.subarray(-16));
      const secret = Buffer.concat([
        dec.update(box.subarray(12, -16)),
        dec.final(),
      ]);
      const otp = new TOTP({
        secret: secret.toString(),
        period: 30,
        digits: 6,
      });
      secret.fill(0);
      const timestamp = Date.now();
      const delta = otp.validate({ token: data.code, timestamp, window: 1 });
      const step = Math.floor(timestamp / 30000) + (delta ?? 0);
      if (delta === null || step <= Number(a.last_step)) {
        await c.query("COMMIT");
        return;
      }
      await c.query(
        "UPDATE tuition.staff_auth SET password_hash=$1,salt=$2,last_step=$3,attempts=0,activation=NULL,activate_until=NULL WHERE subject=$4",
        [derived, salt, step, a.subject],
      );
      const token = random();
      await c.query("DELETE FROM tuition.staff_sessions WHERE expires<=now()");
      await c.query(
        "INSERT INTO tuition.staff_sessions VALUES($1,$2,now()+interval '1 hour')",
        [digest(token), a.subject],
      );
      await c.query("COMMIT");
      return token;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  return {
    async access(token: string) {
      return (await session(token)).subject;
    },
    async email(token: string, subject: string) {
      const row = await session(token);
      if (row.subject !== subject) throw Error();
      return row.email;
    },
    read(req: FastifyRequest) {
      return req.headers.authorization ===
        "Bearer " + digest("client:" + cookie(req))
        ? cookie(req)
        : "";
    },
    routes(app: FastifyInstance) {
      setupRoutes(app, db, origin);
      app.get("/login", async (_, r) =>
        r
          .header(
            "Content-Security-Policy",
            "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
          )
          .header("Referrer-Policy", "no-referrer")
          .type("text/html; charset=utf-8")
          .send(
            origin === productionOrigin
              ? staffPage.replace("Classroom · Preview", "Classroom")
              : staffPage,
          ),
      );
      app.get("/auth.js", async (_, r) =>
        r.type("text/javascript").send("(" + staffBrowser.toString() + ")()"),
      );
      app.post("/api/staff/login", { bodyLimit: 2048 }, async (req, r) => {
        if (req.headers.origin !== origin) return r.code(403).send({});
        const data = credentials.parse(req.body);
        if (hashing) return r.code(429).send({});
        hashing = true;
        try {
          const token = await verify(data);
          if (!token) return r.code(401).send({});
          return r
            .header(
              "Set-Cookie",
              name +
                "=" +
                token +
                "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=3600",
            )
            .send({ client: digest("client:" + token) });
        } finally {
          hashing = false;
        }
      });
      app.post("/api/staff/logout", async (req, r) => {
        if (req.headers.origin !== origin) return r.code(403).send({});
        await db.query("DELETE FROM tuition.staff_sessions WHERE digest=$1", [
          digest(cookie(req)),
        ]);
        return r
          .header(
            "Set-Cookie",
            name + "=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0",
          )
          .send({ ok: true });
      });
    },
  };
}
