import { readFileSync } from "node:fs";
import { manage, serve } from "./owner.mjs";
import { pool } from "./dist/src/db.js";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import assert from "node:assert/strict";
const p = pool(true),
  c = await p.connect(),
  key = randomBytes(32);
const db = {
  connect: async () => ({
    query: (sql, args) =>
      c.query(
        {
          BEGIN: "SAVEPOINT op",
          COMMIT: "RELEASE SAVEPOINT op",
          ROLLBACK: "ROLLBACK TO SAVEPOINT op",
        }[sql] || sql,
        args,
      ),
    release() {},
  }),
};
const call = (b) => manage(db, key, b);
const { app, url } = await serve(db, key);
try {
  await c.query("BEGIN");
  await c.query(readFileSync("owner-role.sql", "utf8"));
  await c.query("SET LOCAL ROLE tuition_console");
  const { origin, hash } = new URL(url);
  const post = (token) =>
    fetch(origin + "/manage", {
      method: "POST",
      headers: {
        origin,
        authorization: "Bearer " + token,
        "content-type": "application/json",
      },
      body: '{"op":"list"}',
    });
  assert.equal((await post("bad")).status, 403);
  assert.equal((await post(hash.slice(1))).status, 200);
  const { code } = await call({ op: "invite" });
  const email = randomUUID() + "@example.test";
  const digest = createHash("sha256").update(code).digest("hex");
  await c.query("RESET ROLE");
  const id = (
    await c.query(
      "UPDATE tuition.setup_requests SET submitted=now(),email=$1,institute='Owner test',administrator='Test' WHERE digest=$2 RETURNING id",
      [email, digest],
    )
  ).rows[0].id;
  await c.query("SET LOCAL ROLE tuition_console");
  const approve = { op: "approve", email, id };
  assert.equal((await call(approve)).code.length, 43);
  await assert.rejects(call(approve));
  const admin = (await call({ op: "list" })).staff.find(
    (a) => a.email === email,
  );
  assert.equal(admin.role, "admin");
  const teacher = { id: admin.school, email: randomUUID() + "@example.test" };
  await call({ ...teacher, op: "teacher", name: "Teacher" });
  await call({ ...teacher, op: "access", enable: false });
  await assert.rejects(call({ ...teacher, op: "reset" }));
  await call({ ...teacher, op: "access", enable: true });
  assert.equal((await call({ ...teacher, op: "reset" })).code.length, 43);
  console.log("Owner console checks passed");
} finally {
  await c.query("ROLLBACK");
  c.release();
  await app.close();
  await p.end();
}
