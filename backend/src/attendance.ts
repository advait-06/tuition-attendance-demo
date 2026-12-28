import { z } from "zod";
import { need, type Route, type Context } from "./api.js";
const id = z.uuid(),
  date = z.iso.date();
const eventFields =
  'id,record_id AS "recordId",event_type AS type,coalesce(corrected_at,occurred_at) AS at,method,sequence_no AS sequence';
async function config({ c, admin }: Pick<Context, "c" | "admin">) {
  const row = (
    await c.query(
      `SELECT face_matching_enabled AS "faceMatchingEnabled",timezone,late_after AS "lateAfter",scheduled_exit AS "scheduledExit",class_days AS "classDays",absence_threshold AS "absenceThreshold",checkout_required AS "checkoutRequired"${admin ? ',contact_email AS "contactEmail",contact_name AS "contactName"' : ""} FROM tuition.institute_settings`,
    )
  ).rows[0];
  return (
    row ?? {
      faceMatchingEnabled: false,
      timezone: "Asia/Kolkata",
      lateAfter: "16:15:00",
      scheduledExit: null,
      classDays: [1, 2, 3, 4, 5, 6],
      absenceThreshold: 3,
      checkoutRequired: false,
    }
  );
}
async function today(ctx: Context) {
  const s = await config(ctx);
  return (
    await ctx.c.query("SELECT (now() AT TIME ZONE $1)::date::text AS day", [
      s.timezone,
    ])
  ).rows[0].day;
}
export function attendance(route: Route) {
  route("GET", "/settings", async (ctx) => ({
    ...(await config(ctx)),
    today: await today(ctx),
  }));
  route("POST", "/attendance/events", async (ctx) => {
    const { c, req, tenant, actor, audit } = ctx;
    const { studentId, action, idempotencyKey } = z
      .strictObject({
        studentId: id,
        action: z.enum(["checkIn", "checkOut"]),
        idempotencyKey: id,
      })
      .parse(req.body);
    return recordEvent(ctx, studentId, idempotencyKey, action);
  });
  route("GET", "/attendance/:id/events", async ({ c, req }) => {
    const record = z.object({ id }).parse(req.params).id;
    return (
      await c.query(
        "SELECT " +
          eventFields +
          " FROM tuition.attendance_events WHERE record_id=$1 ORDER BY sequence_no",
        [record],
      )
    ).rows;
  });
  route(
    "POST",
    "/attendance/:id/corrections",
    async ({ c, req, audit }) => {
      const record = z.object({ id }).parse(req.params).id;
      const { status, reason } = z
        .strictObject({
          status: z.enum(["Late", "Present"]),
          reason: z.string().trim().min(1).max(250),
        })
        .parse(req.body);
      need(
        (
          await c.query(
            "UPDATE tuition.attendance_records SET status=$2,correction_reason=$3,updated_at=now() WHERE id=$1 AND first_check_in IS NOT NULL",
            [record, status, reason],
          )
        ).rowCount,
      );
      await audit("attendance.correct." + status, record);
      return { status };
    },
    true,
  );
  route(
    "PATCH",
    "/attendance/:id/times",
    async (ctx) => {
      const { c, req, audit } = ctx;
      const record = z.object({ id }).parse(req.params).id;
      const { changes } = z
        .strictObject({
          changes: z
            .array(
              z.strictObject({
                id,
                expected: z.iso.datetime({ offset: true }),
                time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
              }),
            )
            .min(1)
            .max(200),
        })
        .parse(req.body);
      const s = await config(ctx);
      const row = (
        await c.query(
          "SELECT attendance_date::text AS day FROM tuition.attendance_records WHERE id=$1 FOR UPDATE",
          [record],
        )
      ).rows[0];
      need(row);
      const events = (
        await c.query(
          "SELECT id,event_type,coalesce(corrected_at,occurred_at) AS at FROM tuition.attendance_events WHERE record_id=$1 ORDER BY sequence_no",
          [record],
        )
      ).rows;
      for (const change of changes) {
        const event = events.find((e) => e.id === change.id);
        need(event);
        need(
          event.at.getTime() === Date.parse(change.expected),
          409,
          "Attendance changed. Refresh and try again.",
        );
        const next = (
          await c.query(
            "SELECT t, t <= clock_timestamp() AND to_char(t AT TIME ZONE $3,'YYYY-MM-DD HH24:MI')=$1::text||' '||$2::text AS valid FROM (SELECT ($1::text::date + $2::text::time) AT TIME ZONE $3 AS t) v",
            [row.day, change.time, s.timezone],
          )
        ).rows[0];
        need(next.valid, 400, "Choose a valid time that is not in the future.");
        await c.query(
          "UPDATE tuition.attendance_events SET corrected_at=$2 WHERE id=$1 AND record_id=$3",
          [change.id, next.t, record],
        );
        await audit(
          "attendance.time." +
            event.at.toISOString() +
            "->" +
            next.t.toISOString(),
          change.id,
        );
        event.at = next.t;
      }
      need(
        events.every((e, i) => !i || events[i - 1].at <= e.at),
        400,
        "Keep entry and exit times in order.",
      );
      const first = events.find((e) => e.event_type === "checkIn"),
        last = events.at(-1);
      need(first);
      await c.query(
        `UPDATE tuition.attendance_records SET first_check_in=$2,last_check_out=$3,
      status=CASE WHEN $4 THEN CASE WHEN ($2::timestamptz AT TIME ZONE $5)::time > $6::time THEN 'Late' ELSE 'Present' END ELSE status END,
      correction_reason=CASE WHEN $4 THEN NULL ELSE correction_reason END,updated_at=clock_timestamp() WHERE id=$1`,
        [
          record,
          first.at,
          last.event_type === "checkOut" ? last.at : null,
          changes.some((e) => e.id === first.id),
          s.timezone,
          s.lateAfter,
        ],
      );
      return { ok: true };
    },
    true,
  );
  for (const path of ["/attendance", "/attendance/today", "/reports"])
    route("GET", path, async (ctx) => {
      const { req, c } = ctx;
      const q = z
        .strictObject({
          history: z.literal("true").optional(),
          start: date.optional(),
          end: date.optional(),
          studentId: id.optional(),
          limit: z.coerce.number().int().min(1).max(1000).default(250),
          offset: z.coerce.number().int().nonnegative().default(0),
        })
        .parse(req.query);
      const day = await today(ctx),
        start = path.endsWith("today") ? day : (q.start ?? day),
        end = path.endsWith("today") ? day : (q.end ?? start);
      need(
        start <= end && Date.parse(end) - Date.parse(start) <= 366 * 86400000,
        400,
        "Invalid range",
      );
      const rows = (
        await c.query(
          `SELECT r.id,r.student_id AS "studentId",s.name,s.roll_number AS "rollNumber",r.attendance_date::text AS date,r.class_snapshot AS cls,r.status,r.first_check_in AS "firstCheckIn",r.last_check_out AS "lastCheckOut",
(SELECT json_agg(json_build_object('id',id,'type',event_type,'at',coalesce(corrected_at,occurred_at),'method',method,'by',coalesce(actor_label,legacy_actor)) ORDER BY sequence_no) FROM tuition.attendance_events WHERE record_id=r.id) events
FROM tuition.attendance_records r JOIN tuition.students s ON s.id=r.student_id AND s.institute_id=r.institute_id
WHERE ($6 OR attendance_date BETWEEN $1 AND $2) AND ($3::uuid IS NULL OR student_id=$3) ORDER BY attendance_date DESC,r.id LIMIT $4 OFFSET $5`,
          [
            start,
            end,
            q.studentId,
            q.limit,
            q.offset,
            path === "/attendance" && !!q.history,
          ],
        )
      ).rows;
      return rows;
    });
  route("POST", "/planned-absences", async ({ req, c, tenant, audit }) => {
    const p = z
      .strictObject({
        studentId: id,
        startDate: date,
        endDate: date,
        note: z.string().max(160).default(""),
      })
      .parse(req.body);
    need(p.startDate <= p.endDate, 400, "Invalid dates");
    const row = (
      await c.query(
        "INSERT INTO tuition.planned_absences(institute_id,student_id,start_date,end_date,reason) SELECT $1,id,$3,$4,$5 FROM tuition.students WHERE id=$2 AND active RETURNING id",
        [tenant, p.studentId, p.startDate, p.endDate, p.note],
      )
    ).rows[0];
    need(row);
    await audit("plan.create", row.id);
    return row;
  });
  route(
    "GET",
    "/planned-absences",
    async ({ c }) =>
      (
        await c.query(
          'SELECT id,student_id AS "studentId",start_date::text AS "startDate",end_date::text AS "endDate",reason AS note FROM tuition.planned_absences ORDER BY start_date DESC',
        )
      ).rows,
  );
  route("DELETE", "/planned-absences/:id", async ({ req, c, audit }) => {
    const plan = z.object({ id }).parse(req.params).id;
    need(
      (
        await c.query("DELETE FROM tuition.planned_absences WHERE id=$1", [
          plan,
        ])
      ).rowCount,
    );
    await audit("plan.delete", plan);
    return { id: plan };
  });
  route("GET", "/alerts/absences", async (ctx) => {
    const s = await config(ctx);
    return (
      await ctx.c.query(
        `SELECT s.id,s.name,days.missed FROM tuition.students s CROSS JOIN LATERAL (
 SELECT array_agg(d::text ORDER BY d DESC) missed FROM (
 SELECT $1::date-n d FROM generate_series(1,366) n
 WHERE $1::date-n >= (s.created_at AT TIME ZONE $2)::date
 AND extract(dow FROM $1::date-n)::integer=ANY($3::integer[])
 AND NOT EXISTS (SELECT 1 FROM tuition.planned_absences p WHERE p.student_id=s.id AND $1::date-n BETWEEN p.start_date AND p.end_date)
 ORDER BY d DESC LIMIT $4) scheduled
 HAVING count(*)=$4 AND NOT bool_or(EXISTS(SELECT 1 FROM tuition.attendance_records a WHERE a.student_id=s.id AND a.attendance_date=d AND first_check_in IS NOT NULL))
) days WHERE s.active`,
        [await today(ctx), s.timezone, s.classDays, s.absenceThreshold],
      )
    ).rows;
  });
}

export async function recordEvent(
  ctx: Pick<Context, "c" | "tenant" | "actorLabel" | "admin" | "audit"> & {
    actor?: string;
  },
  studentId: string,
  idempotencyKey: string,
  action?: string,
  device?: string,
) {
  const { c, tenant, actor, audit } = ctx;
  await c.query(
    "SELECT pg_advisory_xact_lock(hashtextextended(current_setting('app.institute') || lower($1),0))",
    [studentId],
  );
  const student = (
    await c.query(
      "SELECT class_name,active FROM tuition.students WHERE id=$1",
      [studentId],
    )
  ).rows[0];
  need(student);
  const old = (
    await c.query(
      "SELECT e.*,r.student_id FROM tuition.attendance_events e JOIN tuition.attendance_records r ON r.id=e.record_id AND r.institute_id=e.institute_id WHERE e.idempotency_key=$1",
      [idempotencyKey],
    )
  ).rows[0];
  if (old) {
    need(
      (device ? old.device_id === device : old.actor_id === actor) &&
        old.student_id === studentId &&
        (!action || old.event_type === action),
      409,
      "Request key already used",
    );
    return (
      await c.query(
        "SELECT " + eventFields + " FROM tuition.attendance_events WHERE id=$1",
        [old.id],
      )
    ).rows[0];
  }
  need(student.active, 409, "Inactive student");
  const s = await config(ctx);
  const clock = (
    await c.query(
      "SELECT at,(at AT TIME ZONE $1)::date::text AS day,(at AT TIME ZONE $1)::time > $2::time AS late FROM (SELECT date_trunc('milliseconds',clock_timestamp()) at) t",
      [s.timezone, s.lateAfter],
    )
  ).rows[0];
  await c.query(
    "INSERT INTO tuition.attendance_records(institute_id,student_id,attendance_date,class_snapshot,status) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
    [
      tenant,
      studentId,
      clock.day,
      student.class_name,
      clock.late ? "Late" : "Present",
    ],
  );
  const record = (
    await c.query(
      "SELECT id FROM tuition.attendance_records WHERE student_id=$1 AND attendance_date=$2 FOR UPDATE",
      [studentId, clock.day],
    )
  ).rows[0];
  const last = (
    await c.query(
      "SELECT sequence_no,event_type,occurred_at FROM tuition.attendance_events WHERE record_id=$1 ORDER BY sequence_no DESC LIMIT 1",
      [record.id],
    )
  ).rows[0];
  if (device) {
    if (last && clock.at.getTime() - last.occurred_at.getTime() < 30000)
      return null;
    action = last?.event_type === "checkIn" ? "checkOut" : "checkIn";
  }
  need(
    action === (last?.event_type === "checkIn" ? "checkOut" : "checkIn"),
    409,
    "Unexpected event sequence",
  );
  const event = (
    await c.query(
      `INSERT INTO tuition.attendance_events(institute_id,record_id,sequence_no,event_type,occurred_at,method,actor_id,idempotency_key,actor_label,device_id) VALUES($1,$2,$3,$4,$5,$9,$6,$7,$8,$10) RETURNING ${eventFields}`,
      [
        tenant,
        record.id,
        (last?.sequence_no ?? 0) + 1,
        action,
        clock.at,
        device ? null : actor,
        idempotencyKey,
        ctx.actorLabel,
        device ? "camera" : "manual",
        device ?? null,
      ],
    )
  ).rows[0];
  await c.query(
    "UPDATE tuition.attendance_records SET first_check_in=coalesce(first_check_in,$2),last_check_out=$3,updated_at=clock_timestamp() WHERE id=$1",
    [record.id, clock.at, action === "checkOut" ? clock.at : null],
  );
  await audit("attendance." + action, event.id);
  return event;
}
