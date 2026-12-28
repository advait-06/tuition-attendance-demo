import { browser } from "./browser.js";
import type { FastifyInstance } from "fastify";
export function login(app: FastifyInstance) {
  const domain = process.env.COGNITO_DOMAIN,
    client = process.env.COGNITO_CLIENT_ID;
  if (
    !domain ||
    !client ||
    !/^https:\/\/[a-z0-9.-]+$/.test(domain) ||
    !/^[a-z0-9]+$/i.test(client)
  ) {
    app.get("/login", async (_, reply) =>
      reply
        .type("text/html")
        .send(
          "<!doctype html><title>Classroom</title><h1>Classroom</h1><p>Sign-in is not configured. Ask your administrator to configure Cognito. Browser records remain unchanged.</p>",
        ),
    );
    return;
  }
  app.get("/login", async (_, reply) =>
    reply
      .header(
        "Content-Security-Policy",
        "default-src 'none'; script-src 'self'; connect-src 'self' " +
          domain +
          "; frame-ancestors 'none'",
      )
      .header("Referrer-Policy", "no-referrer")
      .type("text/html")
      .send(
        '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Classroom sign in</title><h1>Classroom</h1><p id="status">Sign in to view your institutes.</p><p><label>Teacher invitation code (optional) <input id="invite" type="password" autocomplete="off" maxlength="43"></label></p><button id="sign">Sign in</button> <button id="out">Sign out</button><script src="/auth.js"></script>',
      ),
  );
  app.get("/auth.js", async (_, reply) =>
    reply
      .type("text/javascript")
      .send(`(${browser.toString()})("${domain}","${client}")`),
  );
}
