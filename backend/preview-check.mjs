import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { readdir } from "node:fs/promises";
import { configured, connection } from "./dist/src/neon.js";
const env = {
  NEON_HOST: "ep-example-123.eu-central-1.aws.neon.tech",
  NEON_DATABASE: "neondb",
  NEON_API_PASSWORD: "a".repeat(40),
  FACE_KEY: "b".repeat(64),
  PREVIEW_KEY: "c".repeat(64),
  COGNITO_DOMAIN: "https://example.auth.eu-north-1.amazoncognito.com",
  COGNITO_USER_POOL_ID: "eu-north-1_example",
  COGNITO_CLIENT_ID: "exampleclient",
};
assert.ok(configured(env));
assert.equal(connection(env).user, "tuition_api");
assert.equal(connection(env).ssl.rejectUnauthorized, true);
for (const change of [
  { NEON_HOST: "localhost" },
  { NEON_HOST: env.NEON_HOST + "?sslmode=disable" },
  { FACE_KEY: env.PREVIEW_KEY },
  { COGNITO_DOMAIN: "http://example.test" },
  { NEON_API_PASSWORD: "" },
])
  assert.equal(configured({ ...env, ...change }), false);
const files = await readdir("../.amplify", { recursive: true });
assert.ok(!files.some((f) => /(^|\/)\.env($|\.)|\.tbackup$/.test(f)));
assert.ok(!files.some((f) => f.startsWith("static/backend/")));
const proc = spawn(
  process.execPath,
  ["../.amplify/compute/default/app/backend/dist/src/prototype.js"],
  { env: { HOST: "127.0.0.1", PORT: "31987" }, stdio: "inherit" },
);
try {
  const base = "http://127.0.0.1:31987";
  for (let i = 0; i < 60; i++) {
    if (proc.exitCode !== null) throw Error("Preview failed to start");
    try {
      await fetch(base + "/health");
      break;
    } catch {
      await delay(100);
    }
  }
  assert.match(
    await (await fetch(base + "/login")).text(),
    /Sign-in is paused/,
  );
  for (const path of ["/health", "/api/v1/students", "/api/v1/kiosks/me"]) {
    const r = await fetch(base + path);
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { status: "setup_required" });
  }
  console.log(
    "Packaged preview, TLS configuration and locked setup checks passed",
  );
} finally {
  if (proc.exitCode === null) {
    const done = once(proc, "exit");
    proc.kill();
    await done;
  }
}
