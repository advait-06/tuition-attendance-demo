// Local smoke test of the packaged production entrypoint, no customer writes.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { join } from "node:path";
import { privateFile } from "./backup.mjs";
const [folder] = process.argv.slice(2);
const config = JSON.parse(privateFile(join(folder, "production.json")));
assert.equal(config.STAFF_MODE, "totp-production");
const port = "31989";
const child = spawn(
  process.execPath,
  ["../.amplify/compute/default/app/backend/dist/src/prototype.js"],
  { env: { ...config, HOST: "127.0.0.1", PORT: port }, stdio: "ignore" },
);
try {
  const url = "http://127.0.0.1:" + port;
  let ready = false;
  for (let n = 0; n < 100; n++) {
    assert.equal(child.exitCode, null, "Production entrypoint failed to start");
    try {
      const r = await fetch(url + "/health", {
        signal: AbortSignal.timeout(12000),
      });
      ready = r.ok && (await r.json()).status === "ok";
      break;
    } catch {
      await wait(250);
    }
  }
  assert.ok(ready);
  const login = await fetch(url + "/login");
  assert.equal(login.status, 200);
  const page = await login.text();
  assert.doesNotMatch(page, /Preview|Sign-in is paused/);
  assert.doesNotMatch(page, /Authenticator code/);
  assert.ok(page.includes("/kiosk.html"));
  assert.match(page, /src="\/auth.js"/);
  assert.equal((await fetch(url + "/api/v1/me/institutes")).status, 401);
  console.log(
    "Packaged production login and database readiness passed on loopback",
  );
} finally {
  if (child.exitCode === null && child.signalCode === null) {
    const ended = once(child, "exit");
    child.kill();
    await ended;
  }
}
