import { ownerRoutes } from "./online-owner.js";
import { staffOrigin, productionOrigin } from "./deployment.js";
import { staff } from "./staff.js";
import Fastify from "fastify";
import { api } from "./api.js";
import { cognito } from "./auth.js";
import { configured, runtimePool } from "./neon.js";

async function start() {
  const origin = staffOrigin(process.env.STAFF_MODE);
  if (origin) {
    const { FACE_KEY, PREVIEW_KEY, MFA_KEY, NEON_API_PASSWORD } = process.env;
    const keys = [FACE_KEY, PREVIEW_KEY, MFA_KEY];
    if (
      keys.every((k) => k && /^[a-f0-9]{64}$/.test(k)) &&
      new Set([...keys, NEON_API_PASSWORD]).size === 4
    ) {
      const db = await runtimePool();
      await db.query("SELECT subject FROM tuition.staff_auth LIMIT 0");
      if (origin === productionOrigin) {
        const binding = await db.query(
          "SELECT 1 FROM tuition.deployment WHERE origin=$1",
          [origin],
        );
        if (binding.rowCount !== 1) throw Error("Production binding missing");
      }
      const app = api(db, staff(db, Buffer.from(MFA_KEY!, "hex"), origin));
      ownerRoutes(app, Buffer.from(MFA_KEY!, "hex"), origin);
      app.addHook("onClose", async () => db.end());
      return app;
    }
  } else if (configured(process.env)) {
    const db = await runtimePool();
    const app = api(db, cognito());
    app.addHook("onClose", async () => db.end());
    return app;
  }
  // No demo identity and no fallback to browser storage or the production DB.
  const app = Fastify();
  app.addHook("onRequest", async (_, r) => {
    r.header("Cache-Control", "no-store").header(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
  });
  app.get("/login", async (_, reply) =>
    reply
      .type("text/html; charset=utf-8")
      .send(
        `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Classroom · Preview</title><style>body{background:#f4f7f7;color:#172630;font:17px/1.6 system-ui;margin:0}main{margin:12vh auto;max-width:31rem;padding:2rem}strong{color:#226450}h1{line-height:1.2;font-size:2rem}</style><main><strong>Classroom · Preview</strong><h1>Sign-in is paused</h1><p>This preview still needs a secure database and staff sign-in. No student records are available here.</p><p>Continue using your usual classroom site for attendance.</p></main></html>`,
      ),
  );
  app.setNotFoundHandler(async (_, reply) =>
    reply.code(503).send({ status: "setup_required" }),
  );
  return app;
}
const app = await start();
await app.listen({
  host: process.env.HOST || "127.0.0.1",
  port: Number(process.env.PORT || 3111),
});
