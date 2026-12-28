import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { pool } from "../src/db.js";
import { staff } from "../src/staff.js";
import { api } from "../src/api.js";
test("one-use institute setup accepts details without creating an identity", async () => {
  const owner = pool(true),
    db = pool(),
    origin = "https://example.test";
  const app = api(db, staff(db, randomBytes(32), origin));
  const ticket = randomBytes(32).toString("base64url"),
    digest = createHash("sha256").update(ticket).digest("hex");
  const payload = {
    ticket,
    school: "Example",
    person: "Demo",
    email: ticket.slice(0, 12).toLowerCase() + "@example.test",
    hours: 4,
    kiosks: 1,
    students: 100,
  };
  const submit = (data: object) =>
    app.inject({
      method: "POST",
      url: "/api/staff/setup",
      headers: { origin },
      payload: data,
    });
  try {
    await owner.query(
      "INSERT INTO tuition.setup_requests(digest,expires) VALUES($1,now()+interval '1 day')",
      [digest],
    );
    assert.match((await app.inject("/login")).body, /Set up a new institute/);
    assert.equal((await submit({ ...payload, hours: 25 })).statusCode, 400);
    assert.equal((await submit({ ...payload, role: "admin" })).statusCode, 400);
    const result = await Promise.all([submit(payload), submit(payload)]);
    assert.deepEqual(result.map((r) => r.statusCode).sort(), [202, 409]);
    assert.equal(
      (
        await owner.query(
          "SELECT institute FROM tuition.setup_requests WHERE digest=$1",
          [digest],
        )
      ).rows[0].institute,
      "Example",
    );
    assert.equal(
      (
        await owner.query("SELECT FROM tuition.staff_auth WHERE email=$1", [
          payload.email,
        ])
      ).rowCount,
      0,
    );
  } finally {
    await owner.query("DELETE FROM tuition.setup_requests WHERE digest=$1", [
      digest,
    ]);
    await app.close();
    await db.end();
    await owner.end();
  }
});
