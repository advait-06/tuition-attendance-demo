import Fastify from "fastify";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { Pool } from "pg";

import { connection } from "./dist/src/neon.js";
import { privateFile } from "./backup.mjs";
export { manage } from "./dist/src/manage.js";
import { manage } from "./dist/src/manage.js";

export async function serve(db, key) {
  const app = Fastify({ bodyLimit: 2048 }),
    token = randomBytes(32).toString("hex");
  let origin;
  app.addHook("onRequest", async (req, res) => {
    res
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .header(
        "Content-Security-Policy",
        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      );
    if ("http://" + req.headers.host !== origin) return res.code(403).send({});
  });
  app.get("/", async (_, r) =>
    r
      .type("text/html")
      .send(readFileSync(new URL("./owner.html", import.meta.url))),
  );
  app.get("/owner.js", async (_, r) =>
    r
      .type("text/javascript")
      .send(readFileSync(new URL("./owner.js", import.meta.url))),
  );
  app.post("/manage", async (req, r) => {
    if (
      req.headers.origin !== origin ||
      req.headers.authorization !== "Bearer " + token
    )
      return r.code(403).send({});
    try {
      return await manage(db, key, req.body);
    } catch (e) {
      return r.code(409).send({
        error:
          e.code === "23505"
            ? "That account already exists. Check the staff list."
            : "Unable to complete. Check the details, connection and expiry, then refresh.",
      });
    }
  });
  origin = await app.listen({ host: "127.0.0.1", port: 0 });
  return { app, url: origin + "/#" + token };
}
if (import.meta.main) {
  try {
    const config = JSON.parse(
      privateFile(join(process.argv[2], "production.json")),
    );
    const uri = new URL(readFileSync(0, "utf8").trim());
    if (
      uri.hostname.replace("-pooler.", ".") !== config.NEON_HOST ||
      uri.username !== "tuition_owner" ||
      !uri.password ||
      uri.pathname !== "/tuition"
    )
      throw Error();
    const pool = new Pool({
      ...connection(config),
      user: "tuition_owner",
      password: decodeURIComponent(uri.password),
    });
    await pool.query("SELECT 1 FROM tuition.staff_auth LIMIT 0");
    const { url } = await serve(pool, Buffer.from(config.MFA_KEY, "hex"));
    execFile("open", [url], (err) => {
      if (err) process.exit(1);
    });
    console.log(
      "Owner console open for 15 minutes. Press Control-C to close it now.",
    );
    setTimeout(() => process.exit(0), 900000);
  } catch {
    console.error(
      "Unable to connect. Check your production owner connection and network.",
    );
    process.exit(1);
  }
}
