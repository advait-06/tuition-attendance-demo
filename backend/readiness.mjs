// Standalone rehearsal. Uses only a fresh loopback-only Docker container.
import { backup, unseal } from "./backup.mjs";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { Pool } from "pg";
import { migrate } from "./dist/src/schema.js";
import { bootstrap } from "./dist/src/provision.js";
import { api } from "./dist/src/api.js";
import { frontend } from "./dist/src/frontend.js";
import { chromium } from "playwright-core";
process.env.COGNITO_DOMAIN = "https://auth.test";
process.env.COGNITO_CLIENT_ID = "exampleclient";
process.env.FACE_KEY = randomBytes(32).toString("hex");
let browser, server, db, copy, source;
const password = randomBytes(24).toString("hex"),
  runtime = randomBytes(24).toString("hex");
const docker = (...args) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    env: { ...process.env, POSTGRES_PASSWORD: password },
  }).trim();
const id = docker(
  "run",
  "--pull=never",
  "--rm",
  "-d",
  "-e",
  "POSTGRES_PASSWORD",
  "-p",
  "127.0.0.1::5432",
  "postgres:17-alpine",
);
try {
  const port = Number(docker("port", id, "5432/tcp").split(":").pop());
  assert.ok(Number.isInteger(port) && port > 0);
  const make = (user, database = "tuition") =>
    new Pool({
      host: "127.0.0.1",
      port,
      user,
      password: user === "tuition_api" ? runtime : password,
      database: user === "postgres" ? "postgres" : database,
      max: 5,
    });
  const root = make("postgres");
  for (let i = 0; i < 40; i++) {
    try {
      await root.query("SELECT 1");
      break;
    } catch {
      await pause(500);
    }
  }
  await root.query(
    "CREATE ROLE tuition_owner LOGIN CREATEDB CREATEROLE PASSWORD '" +
      password +
      "'",
  );
  await root.query("CREATE DATABASE tuition OWNER tuition_owner");
  await root.end();
  await migrate(make("tuition_owner"), runtime);
  await migrate(make("tuition_owner"), runtime);
  const admins = Array.from({ length: 8 }, () => randomUUID()),
    teacher = randomUUID(),
    email = "teacher@example.test";
  for (const [i, sub] of admins.entries())
    await bootstrap(make("tuition_owner"), [sub, "Admin " + i, "School " + i]);
  db = make("tuition_api");
  server = api(db, {
    async access(token) {
      if (!admins.includes(token) && token !== teacher) throw Error();
      return token;
    },
    async email(token, sub) {
      if (sub !== teacher || token !== "verified-test") throw Error();
      return email;
    },
  });
  frontend(server, "../dist");
  const origin = await server.listen({ host: "127.0.0.1", port: 0 });
  const call = async (user, path, body, method = body ? "POST" : "GET") => {
    const response = await fetch(origin + "/api/v1" + path, {
      method,
      headers: {
        Authorization: "Bearer " + user,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: JSON.stringify(body),
    });
    assert.ok(response.ok, method + " " + path + " " + response.status);
    return response.json();
  };
  const students = await Promise.all(
    admins.map(async (user, i) => {
      const ids = [];
      for (let n = 0; n < 100; n++)
        ids.push(
          (
            await call(user, "/students", {
              name: "Group " + i + " Student " + n,
              cls: "Math",
            })
          ).id,
        );
      return ids;
    }),
  );
  const times = [],
    start = performance.now();
  await Promise.all(
    admins.map(async (user, i) => {
      async function timed(...args) {
        const t = performance.now();
        const data = await call(user, ...args);
        times.push(performance.now() - t);
        return data;
      }
      for (const studentId of students[i].slice(0, 50)) {
        for (const action of ["checkIn", "checkOut"]) {
          const payload = { studentId, action, idempotencyKey: randomUUID() };
          await timed("/attendance/events", payload);
          if (action === "checkIn") await timed("/attendance/events", payload);
        }
        const roster = await timed("/students");
        assert.equal(roster.length, 100);
        assert.ok(roster.every((s) => students[i].includes(s.id)));
      }
    }),
  );
  const elapsed = performance.now() - start;
  times.sort((a, b) => a - b);
  console.log({
    requests: times.length,
    rps: Math.round((times.length * 1000) / elapsed),
    percentilesMs: [0.5, 0.95, 0.99].map((p) =>
      Math.round(times[Math.ceil(times.length * p) - 1]),
    ),
  });
  function adminPool(database) {
    return new Pool({
      host: "127.0.0.1",
      port,
      user: "postgres",
      password,
      database,
    });
  }
  source = adminPool("tuition");
  const events = async (pool) =>
    (
      await pool.query(
        "select count(*)::int n from tuition.attendance_events group by institute_id order by n",
      )
    ).rows.map((r) => r.n);
  assert.deepEqual(
    await events(source),
    admins.map(() => 100),
  );
  const user = admins[0],
    face = "/students/" + students[0][0] + "/face-template";
  await call(user, "/settings", { faceMatchingEnabled: true }, "PATCH");
  await call(user, face, {
    descriptor: [1, ...Array(127).fill(0)],
    consent: true,
    reference: "synthetic",
  });
  const kiosk = await call(user, "/kiosks", { label: "Desk" });
  await call(user, "/kiosks/pair", { code: kiosk.code });
  const snapshot = async (pool) => {
    const rows = (
      await pool.query(
        "SELECT tablename FROM pg_tables WHERE schemaname='tuition' ORDER BY 1",
      )
    ).rows;
    const result = {};
    for (const { tablename } of rows) {
      assert.match(tablename, /^[a-z_]+$/);
      result[tablename] = (
        await pool.query(
          "SELECT to_jsonb(t)::text AS row FROM tuition." +
            tablename +
            " t ORDER BY 1",
        )
      ).rows.map((r) => r.row);
    }
    return JSON.stringify(result);
  };
  const before = await snapshot(source);
  const run = (...args) => docker("exec", id, ...args);
  let t = performance.now();
  const scratch = mkdtempSync(join(tmpdir(), "tuition-test-"));
  try {
    const key = randomBytes(32);
    const file = backup(
      ["exec", id, "pg_dump", "-U", "postgres", "-Fc", "tuition"],
      key,
      scratch,
    );
    assert.throws(() => unseal(file, randomBytes(32)), /authentication failed/);
    const modified = readFileSync(file);
    modified[30] ^= 1;
    writeFileSync(file + ".corrupt", modified);
    assert.throws(
      () => unseal(file + ".corrupt", key),
      /authentication failed/,
    );
    console.log(
      "Encrypted archive and authentication checks passed",
      modified.length,
    );
    await call(user, face, undefined, "DELETE");
    await call(user, "/kiosks/" + kiosk.id, undefined, "DELETE");
    t = performance.now();
    run("createdb", "-U", "postgres", "-O", "tuition_owner", "restored");
    const input = unseal(file, key);
    try {
      execFileSync(
        "docker",
        [
          "exec",
          "-i",
          id,
          "pg_restore",
          "-U",
          "postgres",
          "--single-transaction",
          "-d",
          "restored",
        ],
        { input },
      );
    } finally {
      input.fill(0);
      key.fill(0);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  console.log("restore ms", Math.round(performance.now() - t));
  copy = adminPool("restored");
  assert.ok((await snapshot(copy)) === before, "restored table mismatch");
  const stale = async (p) =>
    (
      await p.query(
        "SELECT (SELECT count(*)::int FROM tuition.face_templates) AS faces,(SELECT count(*)::int FROM tuition.kiosk_devices WHERE revoked_at IS NULL AND credential_hash IS NOT NULL) AS devices",
      )
    ).rows[0];
  assert.deepEqual(await stale(source), { faces: 0, devices: 0 });
  assert.deepEqual(await stale(copy), { faces: 1, devices: 1 });
  // Disposable synthetic clone only. With no consent ledger, reset access before review.
  assert.equal(
    (await copy.query("SELECT current_database() db")).rows[0].db,
    "restored",
  );
  await copy.query(
    "BEGIN; UPDATE tuition.memberships SET active=false; DELETE FROM tuition.invitations; UPDATE tuition.institute_settings SET face_matching_enabled=false; DELETE FROM tuition.face_templates; UPDATE tuition.kiosk_devices SET revoked_at=now(),credential_hash=NULL,pairing_hash=NULL; COMMIT",
  );
  assert.deepEqual(await stale(copy), { faces: 0, devices: 0 });
  assert.deepEqual(
    await events(copy),
    admins.map(() => 100),
  );
  console.log("Restore comparisons and quarantine passed");
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.route("**/*", (r) =>
    r
      .request()
      .url()
      .startsWith(origin + "/")
      ? r.continue()
      : r.abort(),
  );
  await page.goto(origin + "/login");
  await page.evaluate(
    (token) => sessionStorage.setItem("classroom.access", token),
    user,
  );
  const synced = () =>
    page.locator("[role=status]", { hasText: "Synced" }).waitFor();
  const overflow = [];
  for (const path of ["index", "admin", "migration", "kiosk"]) {
    await page.goto(origin + "/" + path + ".html");
    if (["index", "admin"].includes(path)) await synced();
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 820 });
      const actual = await page.evaluate(
        () => document.documentElement.scrollWidth,
      );
      if (actual > width + 1)
        overflow.push({
          path,
          width,
          actual,
          offenders: await page.evaluate(() =>
            Array.from(document.querySelectorAll("body *"))
              .filter((e) => e.getBoundingClientRect().right > innerWidth)
              .slice(0, 8)
              .map((e) => e.tagName + "." + e.className + "#" + e.id),
          ),
        });
    }
  }
  console.log("overflow", overflow);
  await page.goto(origin + "/index.html");
  await synced();
  const paths = [];
  const count = (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith("/api/v1/")) paths.push(path);
  };
  page.on("request", count);
  const poll = () => page.evaluate(() => AttendanceStore.refresh(true));
  await poll();
  assert.deepEqual(paths, ["/api/v1/me"]);
  paths.length = 0;
  await call(admins[1], "/students", {
    name: "Other institute",
    cls: "Science",
  });
  await poll();
  assert.deepEqual(paths, ["/api/v1/me"]);
  paths.length = 0;
  await call(user, "/students", { name: "Changed roster", cls: "Science" });
  await poll();
  assert.equal(paths.length, 4);
  assert.ok(paths.includes("/api/v1/students"));
  await page.goto(origin + "/admin.html");
  await synced();
  paths.length = 0;
  await poll();
  assert.deepEqual(paths, ["/api/v1/me"]);
  paths.length = 0;
  await call(user, "/students", { name: "Admin change", cls: "English" });
  await poll();
  assert.equal(paths.length, 6);
  assert.ok(paths.includes("/api/v1/students"));
  page.off("request", count);
  console.log(
    "Dashboard idle, independent institute and changed roster checks passed",
  );
  await page.goto(origin + "/index.html");
  await synced();
  let lost = false;
  await page.route("**/attendance/events", async (r) => {
    if (lost) return r.continue();
    const response = await r.fetch();
    assert.ok(response.ok());
    lost = true;
    await r.abort();
  });
  await page.evaluate(
    (id) => AttendanceStore.markEvent(id, "checkIn"),
    students[0][99],
  );
  assert.ok(lost);
  assert.deepEqual(await events(source), [...Array(7).fill(100), 101]);
  await page.goto(origin + "/admin.html");
  await synced();
  await page.fill("#teacherEmail", email);
  await page.click("#inviteTeacher");
  await page.waitForFunction(
    () => document.querySelector("#inviteCode").textContent.length === 43,
  );
  const invitation = await page.textContent("#inviteCode");
  await page.route("https://auth.test/**", async (r) => {
    const url = new URL(r.request().url());
    if (url.pathname === "/oauth2/authorize")
      return r.fulfill({
        status: 302,
        headers: {
          location:
            origin + "/login?code=test&state=" + url.searchParams.get("state"),
        },
      });
    return r.fulfill({
      headers: { "Access-Control-Allow-Origin": origin },
      json: { access_token: teacher, id_token: "verified-test" },
    });
  });
  await page.goto(origin + "/login");
  await page.fill("#invite", invitation);
  await page.click("#sign");
  await page.waitForURL(origin + "/admin.html");
  await synced();
  await page.goto(origin + "/admin.html");
  await synced();
  assert.ok(await page.isHidden("#inviteTeacher"));
  assert.equal((await call(teacher, "/me")).role, "teacher");
  console.log("Lost response replay and teacher onboarding passed");
  assert.deepEqual(overflow, []);
} finally {
  await browser?.close();
  await server?.close();
  await Promise.all([db, copy, source].map((p) => p?.end()));
  docker("stop", "-t", "1", id);
}
