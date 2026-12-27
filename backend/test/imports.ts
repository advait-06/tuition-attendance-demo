import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool, withTenant } from "../src/db.js";
import { api } from "../src/api.js";
import { normalize } from "../src/legacy.js";
test("legacy timestamps reject ambiguous local times", () => {
  assert.throws(
    () =>
      normalize(
        {
          date: "2025-11-02",
          studentId: "1",
          time: "1:30 AM",
          status: "Present",
        },
        "America/New_York",
        0,
      ),
    /ambiguous/,
  );
  assert.throws(
    () =>
      normalize(
        {
          date: "2025-03-09",
          studentId: "1",
          time: "2:30 AM",
          status: "Present",
        },
        "America/New_York",
        0,
      ),
    /ambiguous/,
  );
});
test("admin import, idempotence, reconciliation, isolation and rollback", async () => {
  const owner = pool(true),
    db = pool(),
    app = api(db, {
      async access(t) {
        if (t !== user && t !== teacher) throw Error();
        return t;
      },
      async email() {
        throw Error();
      },
    });

  const [a, b, user, teacher]: string[] = Array.from({ length: 4 }, () =>
    randomUUID(),
  );
  const backup = {
    students: [
      {
        id: "old-1",
        name: "Sample",
        cls: "Pilot",
        rollNumber: "01",
        guardianPhone: "100",
      },
    ],
    records: [
      {
        id: "r1",
        studentId: "old-1",
        date: "2023-01-01",
        status: "Late",
        time: "4:20 PM",
        checkedOutTime: "6:01 pm",
        by: "Former staff",
      },
      {
        studentId: "old-1",
        date: "2023-01-02",
        status: "Present",
        events: [
          { type: "checkIn", at: "2023-01-02T08:00:00Z", method: "admin" },
          { type: "checkOut", at: "2023-01-02T09:00:00Z", method: "camera" },
        ],
      },
    ],
    plannedAbsences: [
      {
        studentId: "old-1",
        startDate: "2023-01-05",
        endDate: "2023-01-06",
        note: "Trip",
      },
    ],
    settings: { absenceThreshold: 5, checkoutRequired: true },
    admin: { name: "Sample Staff" },
  };
  const data = { backup, applySettings: true };
  async function send(
    payload: object | undefined,
    path = "/preview",
    status = 200,
    sub = user,
    tenant = a,
  ) {
    const response = await app.inject({
      method: payload ? "POST" : "GET",
      url: "/api/v1/migrations" + path,
      headers: { authorization: "Bearer " + sub, "x-institute-id": tenant },
      payload,
    });
    assert.equal(response.statusCode, status, response.body);
    return response.json();
  }
  const count = async (table: string) =>
    Number(
      (
        await owner.query(
          "SELECT count(*) n FROM tuition." + table + " WHERE institute_id=$1",
          [a],
        )
      ).rows[0].n,
    );
  try {
    await owner.query(
      "INSERT INTO tuition.institutes(id,name) VALUES($1,'Pilot'),($2,'B')",
      [a, b],
    );
    await owner.query(
      "INSERT INTO tuition.users VALUES($1,$1::uuid::text,'Admin'),($2,$2::uuid::text,'Teacher')",
      [user, teacher],
    );
    await owner.query(
      "INSERT INTO tuition.memberships VALUES($1,$3,'admin',true),($2,$3,'admin',true),($1,$4,'teacher',true)",
      [a, b, user, teacher],
    );
    await send(data, "/preview", 403, teacher);
    await send(
      {
        backup: {
          ...backup,
          students: [{ ...backup.students[0], faceDescriptor: [1] }],
        },
      },
      "/preview",
      400,
    );
    await send({ backup: { ...backup, students: [] } }, "/preview", 400);
    const preview = await send(data);
    assert.equal(preview.report.inferredTimes, 2);
    assert.equal(await count("students"), 0);
    const commit = {
      ...data,
      confirmation: preview.confirmation,
      backupConfirmed: true,
    };
    await send({ ...commit, backupConfirmed: false }, "", 409);
    await send(commit, "", 409, user, b);
    const [one, two] = await Promise.all([send(commit, ""), send(commit, "")]);
    assert.equal(one.id, two.id);
    assert.notEqual(one.alreadyImported, two.alreadyImported);
    assert.equal(await count("students"), 1);
    assert.equal(await count("attendance_events"), 4);
    assert.equal(await count("planned_absences"), 1);
    assert.deepEqual(
      (await send(undefined, "/" + one.id)).report,
      preview.report,
    );
    await send(undefined, "/" + one.id, 404, user, b);
    await send(undefined, "/" + one.id, 403, teacher);
    await withTenant(db, teacher, a, async (c) => {
      for (const table of ["migration_batches", "migration_items"])
        assert.equal(
          (await c.query("SELECT * FROM tuition." + table)).rowCount,
          0,
        );
    });
    const day = (
      await owner.query(
        "SELECT status,first_check_in,last_check_out FROM tuition.attendance_records WHERE institute_id=$1 ORDER BY attendance_date",
        [a],
      )
    ).rows[0];
    assert.equal(day.status, "Late");
    assert.equal(day.first_check_in.toISOString(), "2023-01-01T10:50:00.000Z");
    assert.equal(day.last_check_out.toISOString(), "2023-01-01T12:31:00.000Z");
    assert.equal(
      (
        await owner.query(
          "SELECT absence_threshold FROM tuition.institute_settings WHERE institute_id=$1",
          [a],
        )
      ).rows[0].absence_threshold,
      5,
    );
    const changed = await send({
      backup: {
        ...backup,
        students: [{ ...backup.students[0], name: "Changed" }],
      },
    });
    assert.equal(changed.confirmation, null);
    const more = {
      backup: {
        students: [{ ...backup.students[0], id: "other-device" }],
        records: [
          {
            ...backup.records[0],
            id: "new-record",
            studentId: "other-device",
            date: "2023-01-03",
          },
        ],
      },
    };
    const target = (await send(more)).choices[0].options[0].id;
    const linked = { ...more, links: [{ source: "other-device", target }] };
    const next = await send(linked);
    await send(
      { ...linked, confirmation: next.confirmation, backupConfirmed: true },
      "",
    );
    assert.equal(await count("students"), 1);
    assert.equal(await count("attendance_records"), 3);
    const conflict = await send({
      ...linked,
      backup: {
        ...more.backup,
        records: [
          { ...more.backup.records[0], id: "another", date: "2023-01-01" },
        ],
      },
    });
    assert.equal(conflict.confirmation, null);
    // A forced failure at the audit step must roll back every preceding insert.
    const temp = {
      backup: {
        students: [{ id: "temp", name: "Temp", cls: "Class" }],
        records: [],
      },
    };
    const pre = await send(temp);
    const { imports } = await import("../src/imports.js");
    let run: any;
    imports((method, url, fn) => {
      if (url === "/migrations") run = fn;
    });
    await assert.rejects(
      withTenant(db, user, a, (c) =>
        run({
          c,
          actor: user,
          tenant: a,
          req: {
            body: {
              ...temp,
              confirmation: pre.confirmation,
              backupConfirmed: true,
            },
          },
          audit: async () => {
            throw Error("rollback test");
          },
        }),
      ),
      /rollback test/,
    );
    assert.equal(await count("students"), 1);
    assert.equal(await count("migration_batches"), 2);
    const bulk = {
      backup: {
        students: [{ id: "bulk", name: "Bulk example", cls: "One" }],
        records: Array.from({ length: 1200 }, (_, index) => {
          const date = new Date(Date.UTC(2018, 0, 1 + index))
            .toISOString()
            .slice(0, 10);
          return {
            studentId: "bulk",
            date,
            status: "Present",
            events: [
              { type: "checkIn", at: date + "T08:15:00Z" },
              { type: "checkOut", at: date + "T09:00:00Z" },
            ],
          };
        }),
      },
    };
    const bulkPreview = await send(bulk);
    const before = await count("attendance_events");
    await send(
      {
        ...bulk,
        confirmation: bulkPreview.confirmation,
        backupConfirmed: true,
      },
      "",
    );
    assert.equal((await count("attendance_events")) - before, 2400);
    assert.equal((await send(bulk)).alreadyImported, true);
  } finally {
    await app.close();
    try {
      for (const t of [
        "migration_items",
        "migration_batches",
        "audit_logs",
        "planned_absences",
        "attendance_events",
        "attendance_records",
        "students",
        "institute_settings",
        "memberships",
      ])
        await owner.query(
          "DELETE FROM tuition." + t + " WHERE institute_id IN ($1,$2)",
          [a, b],
        );
      await owner.query("DELETE FROM tuition.users WHERE id IN ($1,$2)", [
        user,
        teacher,
      ]);
      await owner.query("DELETE FROM tuition.institutes WHERE id IN ($1,$2)", [
        a,
        b,
      ]);
    } finally {
      await Promise.all([owner.end(), db.end()]);
    }
  }
});
