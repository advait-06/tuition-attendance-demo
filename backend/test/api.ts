import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { pool } from "../src/db.js";
import { api } from "../src/api.js";
import { cognito } from "../src/auth.js";

test("authenticated HTTP API", async (t) => {
  const owner = pool(true),
    db = pool();
  const [a, b, x, y, guest]: string[] = Array.from({ length: 5 }, () => uuid());
  const server = api(db, {
    async access(token) {
      if (![x, y, guest].includes(token)) throw Error();
      return token;
    },
    async email(token, sub) {
      if (token !== sub) throw Error();
      return "test@example.invalid";
    },
  });
  async function call(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    payload?: Record<string, unknown>,
    user = x,
    status = 200,
    tenant = a,
  ) {
    const response = await server.inject({
      method,
      url: "/api/v1" + url,
      headers: { authorization: "Bearer " + user, "x-institute-id": tenant },
      payload,
    });
    assert.equal(
      response.statusCode,
      status,
      method + " " + url + " " + response.body,
    );
    return response.json();
  }
  try {
    await owner.query(
      "INSERT INTO tuition.institutes(id,name) VALUES ($1,'A'),($2,'B')",
      [a, b],
    );
    await owner.query(
      "INSERT INTO tuition.users VALUES ($1,$1::uuid::text,'Admin'),($2,$2::uuid::text,'Teacher')",
      [x, y],
    );
    await owner.query(
      "INSERT INTO tuition.memberships VALUES($1,$2,'admin',true),($1,$3,'teacher',true)",
      [a, x, y],
    );
    const s = await call("POST", "/students", {
      name: "Sample",
      cls: "Math",
      guardianPhone: "123",
    });
    await t.test(
      "identity, tenant selection and field visibility",
      async () => {
        assert.equal((await server.inject("/api/v1/me")).statusCode, 401);
        await call("GET", "/me", undefined, x, 403, b);
        await call("POST", "/students", { name: "A", cls: "B" }, y, 403);
        await call(
          "POST",
          "/students",
          { name: "A", cls: "B", instituteId: b },
          x,
          400,
        );
        assert.equal(
          (await call("GET", "/students", undefined, y))[0].guardianPhone,
          undefined,
        );
        assert.equal(
          (await call("GET", "/students/" + s.id)).guardianPhone,
          "123",
        );
        await call("PATCH", "/students/" + s.id, {
          version: 1,
          name: "Renamed",
        });
        await call(
          "PATCH",
          "/students/" + s.id,
          { version: 1, name: "Stale" },
          x,
          409,
        );
      },
    );
    await t.test("scheduled classes and absence exclusion", async () => {
      await call("PATCH", "/settings", { timezone: "UTC" }, y, 403);
      await call("PATCH", "/settings", { timezone: "Invalid" }, x, 400);
      await call("PATCH", "/settings", {
        timezone: "UTC",
        classDays: [0, 1, 2, 3, 4, 5, 6],
        absenceThreshold: 2,
      });
      assert.equal((await call("GET", "/settings")).timezone, "UTC");
      await owner.query(
        "UPDATE tuition.students SET created_at=now()-interval '3 days' WHERE id=$1",
        [s.id],
      );
      assert.equal((await call("GET", "/alerts/absences")).length, 1);
      const p = await call(
        "POST",
        "/planned-absences",
        { studentId: s.id, startDate: "2020-01-01", endDate: "2099-01-01" },
        y,
      );
      assert.equal((await call("GET", "/planned-absences")).length, 1);
      assert.equal((await call("GET", "/alerts/absences")).length, 0);
      await call("DELETE", "/planned-absences/" + p.id, undefined, y);
    });
    await t.test(
      "concurrent writes, safe retries, reporting and corrections",
      async () => {
        const post = {
          studentId: s.id,
          action: "checkIn",
          idempotencyKey: uuid(),
        };
        const path = "/attendance/events";
        const results = await Promise.all(
          [post, { ...post, idempotencyKey: uuid() }].map((payload) =>
            server.inject({
              method: "POST",
              url: "/api/v1" + path,
              headers: { authorization: "Bearer " + y },
              payload,
            }),
          ),
        );
        assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
        const win = results.find((r) => r.statusCode === 200)!.json();
        const key = (
          await owner.query(
            "SELECT idempotency_key FROM tuition.attendance_events WHERE id=$1",
            [win.id],
          )
        ).rows[0].idempotency_key;
        assert.equal(
          (await call("POST", path, { ...post, idempotencyKey: key }, y)).id,
          win.id,
        );
        await call("POST", path, {
          ...post,
          action: "checkOut",
          idempotencyKey: uuid(),
        });
        assert.equal(
          (await call("GET", "/attendance/today"))[0].events.length,
          2,
        );
        assert.equal(
          (await call("GET", "/attendance/" + win.recordId + "/events")).length,
          2,
        );
        const edit = "/attendance/" + win.recordId + "/times";
        await call(
          "PATCH",
          "/settings",
          { lateAfter: "00:00", scheduledExit: "20:45" },
          y,
          403,
        );
        await call("PATCH", "/settings", { scheduledExit: "24:00" }, x, 400);
        await call("PATCH", "/settings", {
          lateAfter: "00:00",
          scheduledExit: "20:45",
        });
        assert.equal(
          (await call("GET", "/settings")).scheduledExit,
          "20:45:00",
        );
        const original = (await call("GET", "/attendance/today"))[0].events;
        const changes = original.map((e: any) => ({
          id: e.id,
          expected: e.at,
          time: "00:00",
        }));
        await call("PATCH", edit, { changes }, y, 403);
        await call(
          "PATCH",
          edit,
          { changes: [changes[0], { ...changes[1], id: uuid() }] },
          x,
          404,
        );
        await call("PATCH", edit, { changes });
        await call("PATCH", edit, { changes }, x, 409);
        const updated = (await call("GET", "/reports"))[0];
        assert.equal(updated.status, "Present");
        assert.equal(updated.events[0].at.slice(11, 16), "00:00");
        assert.equal(updated.lastCheckOut.slice(11, 16), "00:00");
        assert.equal(
          (
            await owner.query(
              "SELECT occurred_at FROM tuition.attendance_events WHERE id=$1",
              [win.id],
            )
          ).rows[0].occurred_at.toISOString(),
          win.at,
        );
        const correction = { status: "Late", reason: "Confirmed" };
        await call(
          "POST",
          "/attendance/" + win.recordId + "/corrections",
          correction,
          y,
          403,
        );
        await call(
          "POST",
          "/attendance/" + win.recordId + "/corrections",
          correction,
        );
        await call("DELETE", "/students/" + s.id);
        assert.equal((await call("GET", "/reports"))[0].status, "Late");
        await call("POST", "/students/" + s.id + "/restore");
      },
    );
    await t.test("single use invitation and device revocation", async () => {
      const { code } = await call("POST", "/members/invite", {
        email: "test@example.invalid",
      });
      await call("POST", "/members/accept", { code, idToken: x }, guest, 403);
      await call("POST", "/members/accept", { code, idToken: guest }, guest);
      await call(
        "POST",
        "/members/accept",
        { code, idToken: guest },
        guest,
        403,
      );
      assert.equal(
        (await call("GET", "/me", undefined, guest)).role,
        "teacher",
      );
      const kiosk = await call("POST", "/kiosks", { label: "Test" });
      await call("GET", "/kiosks", undefined, y, 403);
      assert.equal((await call("GET", "/kiosks")).length, 1);
      const device = await call("POST", "/kiosks/pair", { code: kiosk.code });
      await call("POST", "/kiosks/pair", { code: kiosk.code }, x, 403);
      await call("GET", "/kiosks/me", undefined, device.token);
      await call("GET", "/students", undefined, device.token, 401);
      await call("DELETE", "/kiosks/" + kiosk.id);
      await call("GET", "/kiosks/me", undefined, device.token, 401);
      assert.ok(
        (
          await owner.query(
            "SELECT 1 FROM tuition.audit_logs WHERE institute_id=$1",
            [a],
          )
        ).rowCount,
      );
    });
  } finally {
    await server.close();
    try {
      for (const table of [
        "invitations",
        "audit_logs",
        "planned_absences",
        "attendance_events",
        "attendance_records",
        "students",
        "kiosk_devices",
        "institute_settings",
        "memberships",
      ])
        await owner.query(
          "DELETE FROM tuition." + table + " WHERE institute_id=$1",
          [a],
        );
      await owner.query(
        "DELETE FROM tuition.users WHERE cognito_sub IN ($1,$2,$3)",
        [x, y, guest],
      );
      await owner.query("DELETE FROM tuition.institutes WHERE id IN ($1,$2)", [
        a,
        b,
      ]);
    } finally {
      await Promise.all([owner.end(), db.end()]);
    }
  }
});
test("running verifier fails closed", async () => {
  const db = pool(),
    server = api(db, cognito());
  try {
    assert.equal(
      (
        await server.inject({
          url: "/api/v1/me",
          headers: { authorization: "Bearer invalid" },
        })
      ).statusCode,
      401,
    );
  } finally {
    await server.close();
    await db.end();
  }
});
