import Fastify from "fastify";
import { api } from "./api.js";
import { cognito } from "./auth.js";
import { configured, runtimePool } from "./neon.js";

async function start() {
  if (configured(process.env)) {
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
