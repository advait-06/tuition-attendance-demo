// Standalone rehearsal. Uses only a fresh loopback-only Docker container.
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { Pool } from "pg";
import { migrate } from "./dist/src/schema.js";
import { bootstrap } from "./dist/src/provision.js";
import { api } from "./dist/src/api.js";
import { gateway } from "./dist/src/lambda.js";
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
  const make = (user) =>
    new Pool({
      host: "127.0.0.1",
      port,
      user,
      password: user === "tuition_api" ? runtime : password,
      database: user === "postgres" ? "postgres" : "tuition",
      max: 1,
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
  const sub = randomUUID();
  const school = await bootstrap(make("tuition_owner"), [
    sub,
    "Example Admin",
    "Example Institute",
  ]);
  const db = make("tuition_api");
  const server = api(db, {
    async access(token) {
      if (token !== sub) throw Error();
      return token;
    },
    async email() {
      throw Error();
    },
  });
  const proxy = gateway(server);
  await server.ready();
  const invoke = async (method, path, body, token = sub) => {
    const result = await proxy(
      {
        version: "2.0",
        routeKey: "ANY /api/v1/{proxy+}",
        rawPath: "/api/v1/" + path,
        rawQueryString: "",
        requestContext: {
          stage: "$default",
          http: { method, path: "/api/v1/" + path, sourceIp: "127.0.0.1" },
        },
        headers: {
          authorization: "Bearer " + token,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        isBase64Encoded: false,
      },
      {},
    );
    assert.equal(result.statusCode, 200, result.body);
    return JSON.parse(result.body);
  };
  assert.equal((await invoke("GET", "me")).instituteId, school.instituteId);
  const student = await invoke("POST", "students", {
    name: "Demo",
    cls: "Test",
  });
  await invoke("PATCH", "settings", { faceMatchingEnabled: true });
  process.env.FACE_KEY = randomBytes(32).toString("hex");
  const descriptor = Array.from({ length: 128 }, (_, i) => Number(i === 0));
  await invoke("POST", "students/" + student.id + "/face-template", {
    descriptor,
    consent: true,
    reference: "synthetic",
  });
  const device = await invoke("POST", "kiosks", { label: "Synthetic" });
  const pair = await invoke("POST", "kiosks/pair", { code: device.code });
  const match = await invoke(
    "POST",
    "kiosks/scan",
    { descriptor, idempotencyKey: randomUUID() },
    pair.token,
  );
  assert.equal(match.type, "checkIn");
  assert.equal((await db.query("SELECT * FROM tuition.students")).rowCount, 0);
  await server.close();
  await db.end();
  console.log(
    "Non-superuser migrations, API Gateway v2 adapter, staff and kiosk flow passed",
  );
} finally {
  docker("stop", "-t", "1", id);
}
