import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid, randomBytes } from "node:crypto";
import { api } from "../src/api.js";
import { pool } from "../src/db.js";

test("encrypted face enrollment, consent, isolation and automatic attendance", async () => {
  process.env.FACE_KEY = randomBytes(32).toString("hex");
  const db = pool(),
    owner = pool(true),
    app = api(db, {
      async access(t) {
        if (t !== admin && t !== teacher) throw Error();
        return t;
      },
      async email() {
        throw Error();
      },
    });
  const [a, b, admin, teacher]: string[] = Array.from({ length: 4 }, () =>
    uuid(),
  );
  const vector = (n: number): number[] =>
    Array.from({ length: 128 }, (_, i) => (i === n ? 1 : 0));
  const descriptor = vector(1);
  async function call(
    path: string,
    payload?: Record<string, unknown>,
    token = admin,
    tenant = a,
    status = 200,
    method: "POST" | "PATCH" | "DELETE" | "GET" = "POST",
  ) {
    const r = await app.inject({
      method,
      url: "/api/v1" + path,
      headers: { authorization: "Bearer " + token, "x-institute-id": tenant },
      payload,
    });
    assert.equal(r.statusCode, status, path + " " + r.body);
    return r.json();
  }
  try {
    await owner.query(
      "INSERT INTO tuition.institutes(id,name) VALUES($1,'A'),($2,'B')",
      [a, b],
    );
    await owner.query(
      "INSERT INTO tuition.users VALUES($1,$1::uuid::text,'Admin'),($2,$2::uuid::text,'Teacher')",
      [admin, teacher],
    );
    await owner.query(
      "INSERT INTO tuition.memberships VALUES($1,$3,'admin',true),($2,$3,'admin',true),($1,$4,'teacher',true)",
      [a, b, admin, teacher],
    );
    const s = await call("/students", { name: "Synthetic", cls: "One" });
    const path = "/students/" + s.id + "/face-template";
    const enrollment = { descriptor, reference: "test-only", consent: true };
    await call(path, enrollment, admin, a, 403);
    for (const tenant of [a, b])
      await call(
        "/settings",
        { faceMatchingEnabled: true },
        admin,
        tenant,
        200,
        "PATCH",
      );
    await call(path, { ...enrollment, consent: false }, admin, a, 400);
    await call(path, { ...enrollment, descriptor: [] }, admin, a, 400);
    await call(path, { ...enrollment, image: "invalid" }, admin, a, 400);
    await call(path, enrollment, teacher, a, 403);
    await call(path, enrollment);
    const row = (
      await owner.query(
        "SELECT encrypted_descriptor FROM tuition.face_templates WHERE student_id=$1",
        [s.id],
      )
    ).rows[0];
    assert.equal(row.encrypted_descriptor.length, 540);
    assert.equal(
      row.encrypted_descriptor.includes(
        Buffer.from(Float32Array.from(descriptor).buffer),
      ),
      false,
    );
    const other = await call("/students", { name: "Other", cls: "Two" });
    await call(
      "/students/" + other.id + "/face-template",
      enrollment,
      admin,
      a,
      409,
    );
    assert.equal(
      (await call("/face-matches", { descriptor }, teacher)).studentId,
      s.id,
    );
    assert.equal(
      (await call("/face-matches", { descriptor }, admin, b)).studentId,
      null,
    );
    const kiosk = await call("/kiosks", { label: "Front desk" });
    const { token } = await call("/kiosks/pair", { code: kiosk.code });
    const scan = (v = descriptor, key = uuid(), status = 200) =>
      call(
        "/kiosks/scan",
        { descriptor: v, idempotencyKey: key },
        token,
        b,
        status,
      );
    assert.equal((await scan(vector(2))).status, "unmatched");
    const second = descriptor.slice();
    second[4] = 0.8;
    await call("/students/" + other.id + "/face-template", {
      ...enrollment,
      descriptor: second,
    });
    const between = descriptor.slice();
    between[4] = 0.4;
    assert.equal((await scan(between)).status, "unmatched");
    assert.equal(
      (
        await owner.query(
          "SELECT 1 FROM tuition.attendance_events WHERE institute_id=$1",
          [a],
        )
      ).rowCount,
      0,
    );
    const key = uuid();
    const [first, retry] = await Promise.all([
      scan(descriptor, key),
      scan(descriptor, key),
    ]);
    assert.deepEqual(first, retry);
    assert.equal(first.type, "checkIn");
    assert.deepEqual(Object.keys(first).sort(), [
      "at",
      "name",
      "status",
      "type",
    ]);
    assert.equal((await scan()).status, "recent");
    await owner.query(
      "UPDATE tuition.attendance_events SET occurred_at=occurred_at-interval '40 seconds' WHERE institute_id=$1",
      [a],
    );
    assert.equal((await scan()).type, "checkOut");
    await call(path, undefined, admin, a, 200, "DELETE");
    assert.equal((await scan()).status, "unmatched");
    await call(path, enrollment);
    await call(
      "/settings",
      { faceMatchingEnabled: false },
      admin,
      a,
      200,
      "PATCH",
    );
    await scan(descriptor, uuid(), 403);
    await call(
      "/settings",
      { faceMatchingEnabled: true },
      admin,
      a,
      200,
      "PATCH",
    );
    await call(
      "/students/" + s.id,
      { active: false, version: 1 },
      admin,
      a,
      200,
      "PATCH",
    );
    assert.equal(
      (
        await owner.query(
          "SELECT 1 FROM tuition.face_templates WHERE student_id=$1",
          [s.id],
        )
      ).rowCount,
      0,
    );
    await call("/kiosks/" + kiosk.id, undefined, admin, a, 200, "DELETE");
    await scan(descriptor, uuid(), 401);
    assert.equal(
      (
        await owner.query(
          "SELECT 1 FROM tuition.attendance_events WHERE institute_id=$1 AND method='camera' AND device_id=$2",
          [a, kiosk.id],
        )
      ).rowCount,
      2,
    );
  } finally {
    await app.close();
    try {
      for (const table of [
        "face_templates",
        "audit_logs",
        "attendance_events",
        "attendance_records",
        "kiosk_devices",
        "students",
        "institute_settings",
        "memberships",
      ])
        await owner.query(
          "DELETE FROM tuition." + table + " WHERE institute_id IN ($1,$2)",
          [a, b],
        );
      await owner.query("DELETE FROM tuition.users WHERE id IN ($1,$2)", [
        admin,
        teacher,
      ]);
      await owner.query("DELETE FROM tuition.institutes WHERE id IN ($1,$2)", [
        a,
        b,
      ]);
    } finally {
      await Promise.all([db.end(), owner.end()]);
    }
  }
});
