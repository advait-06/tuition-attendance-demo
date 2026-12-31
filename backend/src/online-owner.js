import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { Pool } from "pg";
import { connection } from "./neon.js";
import { manage } from "./manage.js";
import { ownerPage, ownerScript } from "./owner-assets.js";
const digest = (value) => createHash("sha256").update(value).digest("hex");
export const consolePassword = (key) =>
  createHmac("sha256", key).update("classroom/console-db/v1").digest("hex");
export const verifier = (email, password) =>
  digest(JSON.stringify([email.trim().toLowerCase(), password]));
const cookie = "__Host-tuition-owner";
const loginPage = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Classroom · Owner sign-in</title><style>*{box-sizing:border-box}body{background:#eff6f3;color:#17352e;font:16px/1.55 system-ui;margin:0}main{max-width:420px;margin:10vh auto;padding:32px;background:white;border-radius:18px}small{color:#226450;letter-spacing:2px}input,button{font:inherit;display:block;width:100%;padding:12px;border:1px solid #c2d8d0;border-radius:9px;margin:6px 0 20px}button{background:#195844;color:white;cursor:pointer}p{color:#854429}</style><main><small>CLASSROOM / PRIVATE</small><h1>Owner sign-in</h1><form method="post"><label>Email<input type="email" id="email" autocomplete="username" required></label><label>Password<input type="password" id="password" autocomplete="current-password" required></label><button>Sign in</button></form><p role="status"></p></main><script src="/api/owner/login.js"></script></html>`;
function browser() {
  const f = document.querySelector("form"),
    pass = document.querySelector("#password");
  f.onsubmit = async (e) => {
    e.preventDefault();
    f.querySelector("button").disabled = true;
    try {
      const res = await fetch("/api/owner/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: document.querySelector("#email").value,
          password: pass.value,
        }),
      });
      if (res.ok) return location.replace("/owner");
      document.querySelector("p").textContent =
        res.status === 401
          ? "Check your details. After five failures wait 15 minutes."
          : "Owner service unavailable. Try again later.";
    } catch {
      document.querySelector("p").textContent =
        "Connection interrupted. Try again.";
    } finally {
      pass.value = "";
      f.querySelector("button").disabled = false;
    }
  };
}
export function ownerRoutes(app, key, origin) {
  const db = new Pool({
    ...connection(process.env),
    user: "tuition_console",
    password: consolePassword(key),
    max: 1,
    idleTimeoutMillis: 5000,
  });
  db.on("error", () => console.error("Console connection unavailable"));
  app.addHook("onClose", async () => db.end());
  const token = (req) =>
    req.headers.cookie?.match(
      /(?:^|;\s*)__Host-tuition-owner=([\w-]{43})(?:;|$)/,
    )?.[1];
  const valid = async (req) =>
    !!token(req) &&
    (
      await db.query(
        "SELECT 1 FROM console_private.sessions WHERE digest=$1 AND expires>now()",
        [digest(token(req))],
      )
    ).rowCount === 1;
  const allowed = (req) =>
    req.headers.origin === origin &&
    req.headers["content-type"] === "application/json";
  const set = (r, t) =>
    r.header(
      "Set-Cookie",
      cookie +
        "=" +
        t +
        "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" +
        (t ? 900 : 0),
    );
  app.get("/owner", async (req, r) =>
    r
      .header(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
      )
      .header("Referrer-Policy", "no-referrer")
      .type("text/html; charset=utf-8")
      .send(
        (await valid(req))
          ? ownerPage.replaceAll(
              "https://tuition-attendance-demo.amplify.app",
              origin,
            )
          : loginPage,
      ),
  );
  app.get("/api/owner/login.js", async (_, r) =>
    r.type("text/javascript").send("(" + browser.toString() + ")()"),
  );
  app.get("/api/owner/dashboard.js", async (req, r) =>
    (await valid(req))
      ? r.type("text/javascript").send(ownerScript)
      : r.code(401).send({}),
  );
  app.post("/api/owner/login", { bodyLimit: 1024 }, async (req, r) => {
    if (!allowed(req)) return r.code(403).send({});
    const { email, password } = req.body || {};
    if (typeof email !== "string" || typeof password !== "string")
      return r.code(401).send({});
    const hash = verifier(email, password);
    const result = await db.query(
      `UPDATE console_private.login SET attempts=CASE WHEN started<now()-interval '15 minutes' THEN 1 ELSE attempts+1 END,started=CASE WHEN started<now()-interval '15 minutes' THEN now() ELSE started END WHERE attempts<5 OR started<now()-interval '15 minutes' RETURNING verifier`,
    );
    if (
      !result.rowCount ||
      !timingSafeEqual(Buffer.from(hash), Buffer.from(result.rows[0].verifier))
    )
      return r.code(401).send({});
    const t = randomBytes(32).toString("base64url");
    await db.query("UPDATE console_private.login SET attempts=0");
    await db.query("DELETE FROM console_private.sessions WHERE expires<=now()");
    await db.query(
      "INSERT INTO console_private.sessions VALUES($1,now()+interval '15 minutes')",
      [digest(t)],
    );
    return set(r, t).send({ ok: true });
  });
  app.post("/api/owner/logout", async (req, r) => {
    if (!allowed(req)) return r.code(403).send({});
    if (token(req))
      await db.query("DELETE FROM console_private.sessions WHERE digest=$1", [
        digest(token(req)),
      ]);
    return set(r, "").send({ ok: true });
  });
  app.post("/api/owner/manage", { bodyLimit: 2048 }, async (req, r) => {
    if (!allowed(req) || !(await valid(req))) return r.code(401).send({});
    try {
      return await manage(db, key, req.body);
    } catch (e) {
      return r
        .code(409)
        .send({
          error:
            e.code === "23505"
              ? "Account already exists."
              : "Review details and expiry, then refresh.",
        });
    }
  });
}
