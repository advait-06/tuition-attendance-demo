import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { need, type Route, type Context } from "./api.js";
import { normalize, parseInput } from "./legacy.js";
const localSecret = randomBytes(32);
const digest = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
const clean = (v: string) =>
  v.trim().normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
type Row = Record<string, unknown>;
const version = "classroom-v2";
export function imports(route: Route) {
  route("POST", "/migrations/preview", (ctx) => run(ctx, false), true);
  route("POST", "/migrations", (ctx) => run(ctx, true), true);
  route(
    "GET",
    "/migrations/:id",
    async ({ req, c }) => {
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      const result = (
        await c.query(
          "SELECT id,created_at,report FROM tuition.migration_batches WHERE id=$1",
          [id],
        )
      ).rows[0];
      need(result);
      return result;
    },
    true,
  );
}
async function run(ctx: Context, commit: boolean) {
  const { c, tenant, actor, req, audit } = ctx;
  const input = parseInput(req.body);
  const { backup, links, applySettings } = input;
  need(
    backup.students.length || applySettings,
    400,
    "No student data selected",
  );
  const fingerprint = digest({ backup, links, applySettings });
  // Serialize imports for this institute. All checks and writes use the same transaction.
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,2))", [
    tenant,
  ]);
  const previous = (
    await c.query(
      "SELECT id,report FROM tuition.migration_batches WHERE fingerprint=$1",
      [fingerprint],
    )
  ).rows[0];
  if (previous) return { ...previous, alreadyImported: true };
  const current = (await c.query("SELECT * FROM tuition.institute_settings"))
    .rows[0];
  const zone = current?.timezone || "Asia/Kolkata";
  const existing = (
    await c.query(
      "SELECT id,name,class_name,roll_number,deleted_at,version FROM tuition.students ORDER BY id",
    )
  ).rows;
  const byId = new Map(existing.map((s) => [s.id, s]));
  const pupils = new Map<string, typeof existing>();
  const keys = (name: string, cls: string, roll: string) => [
    "name:" + clean(name),
    ...(roll ? ["roll:" + JSON.stringify([clean(cls), clean(roll)])] : []),
  ];
  for (const s of existing)
    for (const k of keys(s.name, s.class_name, s.roll_number)) {
      if (!pupils.has(k)) pupils.set(k, []);
      pupils.get(k)!.push(s);
    }
  const mapped = (
    await c.query(
      "SELECT entity_type,source_id,target_id,source_digest FROM tuition.migration_items WHERE source_namespace=$1",
      [version],
    )
  ).rows;
  const old = new Map(
    mapped.map((m) => [m.entity_type + ":" + m.source_id, m]),
  );
  const batch = randomUUID(),
    items: Row[] = [],
    students: Row[] = [],
    records: Row[] = [],
    events: Row[] = [],
    plans: Row[] = [];
  const targets = new Map<string, string>(),
    seen = new Set<string>(),
    seenStudents = new Set<string>(),
    days = new Set<string>(),
    ranges = new Set<string>();
  const conflicts: string[] = [],
    choices: {
      source: string;
      name: string;
      options: { id: string; label: string }[];
    }[] = [];
  const linked = new Map(links.map((l) => [l.source, l.target]));
  need(linked.size === links.length, 400, "Duplicate student links");
  const counts = { students: 0, records: 0, events: 0, plannedAbsences: 0 };
  let inferred = 0,
    reused = 0,
    matched = 0;
  function map(
    kind: string,
    source: string,
    data: unknown,
    target = randomUUID() as string,
  ) {
    const k = kind + ":" + source;
    need(!seen.has(k), 400, "Duplicate " + kind + " ID " + source);
    seen.add(k);
    const prior = old.get(k),
      hash = digest(data);
    if (prior) {
      if (prior.source_digest !== hash)
        conflicts.push(
          kind +
            " " +
            source +
            " changed since its previous import. Compare with the prior backup.",
        );
      reused++;
      return { id: prior.target_id as string, skip: true };
    }
    items.push({
      batch_id: batch,
      source_namespace: version,
      entity_type: kind,
      source_id: source,
      target_id: target,
      source_digest: hash,
    });
    return { id: target, skip: false };
  }
  const classes = new Map<string, string>();
  const used = new Set<string>();
  for (const s of backup.students) {
    classes.set(s.id, s.cls);
    const prior = old.get("student:" + s.id);
    const candidates = [
      ...new Set(
        keys(s.name, s.cls, s.rollNumber).flatMap((k) => pupils.get(k) || []),
      ),
    ];
    const options = candidates.filter((o) => !o.deleted_at);
    if (!prior && !options.length && candidates.length)
      conflicts.push(
        "An archived student matches " + s.name + ". Review before importing.",
      );
    const target = linked.get(s.id);
    if (target)
      need(
        options.some((o) => o.id === target) &&
          (!prior || prior.target_id === target),
        400,
        "Invalid student link",
      );
    const m = map("student", s.id, s, target);
    targets.set(s.id, m.id);
    need(
      !used.has(m.id),
      400,
      "Multiple source students linked to one student",
    );
    used.add(m.id);
    if (m.skip) {
      if (!byId.has(m.id) || byId.get(m.id).deleted_at)
        conflicts.push("Missing or archived target for " + s.name);
      continue;
    }
    if (target) {
      matched++;
      continue;
    }
    if (options.length) {
      choices.push({
        source: s.id,
        name: s.name,
        options: options.map((o) => ({
          id: o.id,
          label:
            o.name + " · " + o.class_name + " · " + (o.roll_number || o.id),
        })),
      });
      continue;
    }
    const identity = JSON.stringify([
      clean(s.name),
      clean(s.cls),
      clean(s.rollNumber),
    ]);
    if (seenStudents.has(identity))
      conflicts.push("Duplicate student in backup: " + s.name + " · " + s.cls);
    seenStudents.add(identity);
    students.push({
      id: m.id,
      name: s.name,
      class_name: s.cls,
      roll_number: s.rollNumber,
      guardian_name: s.guardianName,
      guardian_phone: s.guardianPhone,
      active: s.active,
      created_at: s.createdAt || new Date().toISOString(),
    });
  }
  for (const key of linked.keys())
    need(targets.has(key), 400, "Unknown linked student");
  const occupied = new Set(
    (
      await c.query(
        "SELECT student_id,attendance_date::text AS day FROM tuition.attendance_records WHERE student_id=ANY($1::uuid[])",
        [[...targets.values()]],
      )
    ).rows.map((r) => r.student_id + ":" + r.day),
  );
  const booked = new Set(
    (
      await c.query(
        "SELECT student_id,start_date::text a,end_date::text b FROM tuition.planned_absences WHERE student_id=ANY($1::uuid[])",
        [[...targets.values()]],
      )
    ).rows.map((r) => [r.student_id, r.a, r.b].join(":")),
  );
  for (const [i, r] of backup.records.entries()) {
    const target = targets.get(r.studentId);
    need(target, 400, "Missing student for record " + (i + 1));
    const data = normalize(r, zone, i);
    inferred += data.events.filter((e) => e.inferred).length;
    counts.events += data.events.length;
    const day = target + ":" + r.date;
    need(!days.has(day), 400, "Duplicate student day at record " + (i + 1));
    days.add(day);
    const m = map("attendance", r.id ?? digest([r.studentId, r.date]), data);
    if (m.skip) continue;
    if (occupied.has(day))
      conflicts.push(
        "Attendance already exists for student " +
          r.studentId +
          " on " +
          r.date +
          ". Review record " +
          (i + 1) +
          ".",
      );
    const last = data.events.at(-1);
    records.push({
      id: m.id,
      student_id: target,
      attendance_date: r.date,
      class_snapshot: r.cls || classes.get(r.studentId),
      status: r.status,
      first_check_in: data.events[0]?.at,
      last_check_out: last?.type === "checkOut" ? last.at : null,
    });
    data.events.forEach((e, j) =>
      events.push({
        record_id: m.id,
        sequence_no: j + 1,
        event_type: e.type,
        occurred_at: e.at,
        method: e.method,
        legacy_actor: e.by,
        idempotency_key: randomUUID(),
      }),
    );
  }
  for (const [i, p] of backup.plannedAbsences.entries()) {
    const target = targets.get(p.studentId);
    need(
      target && p.startDate <= p.endDate,
      400,
      "Invalid planned absence " + (i + 1),
    );
    const range = [target, p.startDate, p.endDate].join(":");
    need(!ranges.has(range), 400, "Duplicate absence " + (i + 1));
    ranges.add(range);
    const m = map(
      "absence",
      p.id ?? digest([p.studentId, p.startDate, p.endDate]),
      p,
    );
    if (m.skip) continue;
    if (booked.has(range))
      conflicts.push(
        "Planned absence already exists for student " +
          p.studentId +
          " on " +
          p.startDate,
      );
    plans.push({
      id: m.id,
      student_id: target,
      start_date: p.startDate,
      end_date: p.endDate,
      reason: p.note,
      created_at: p.createdAt || new Date().toISOString(),
    });
  }
  counts.students = backup.students.length;
  counts.records = backup.records.length;
  counts.plannedAbsences = backup.plannedAbsences.length;
  const inserted = {
    students: students.length,
    records: records.length,
    events: events.length,
    plannedAbsences: plans.length,
  };
  const report = {
    source: counts,
    inserted,
    reused,
    linked: matched,
    inferredTimes: inferred,
    timezone: zone,
    settingsApplied: applySettings,
  };
  const blocked = conflicts.length > 0 || choices.length > 0;
  const confirmation = createHmac(
    "sha256",
    process.env.PREVIEW_KEY || localSecret,
  )
    .update(
      JSON.stringify([
        actor,
        tenant,
        fingerprint,
        report,
        applySettings ? current : null,
        links.map((l) => byId.get(l.target)),
        blocked,
      ]),
    )
    .digest("hex");
  if (!commit)
    return {
      report,
      conflicts: conflicts.slice(0, 100),
      conflictCount: conflicts.length,
      choices,
      confirmation: blocked ? null : confirmation,
    };
  need(
    input.backupConfirmed && input.confirmation === confirmation && !blocked,
    409,
    "Preview again and confirm your backup before importing",
  );
  await c.query(
    "INSERT INTO tuition.migration_batches(institute_id,id,fingerprint,status,report,imported_by) VALUES($1,$2,$3,'completed',$4,$5)",
    [tenant, batch, fingerprint, report, actor],
  );
  // Column names come exclusively from the fixed row constructors above.
  async function insert(table: string, rows: Row[]) {
    for (let i = 0; i < rows.length; i += 1000) {
      const chunk = rows.slice(i, i + 1000),
        columns = Object.keys(chunk[0]).join(",");
      const result = await c.query(
        `INSERT INTO tuition.${table} (institute_id,${columns}) SELECT $1,${columns} FROM jsonb_populate_recordset(NULL::tuition.${table},$2::jsonb)`,
        [tenant, JSON.stringify(chunk)],
      );
      need(
        result.rowCount === chunk.length,
        409,
        "Import reconciliation failed",
      );
    }
  }
  await insert("students", students);
  await insert("attendance_records", records);
  await insert("attendance_events", events);
  await insert("planned_absences", plans);
  await insert("migration_items", items);
  if (applySettings) {
    const s = backup.settings;
    await c.query(
      "INSERT INTO tuition.institute_settings(institute_id) VALUES($1) ON CONFLICT DO NOTHING",
      [tenant],
    );
    await c.query(
      "UPDATE tuition.institute_settings SET checkout_required=coalesce($1,checkout_required),absence_threshold=coalesce($2,absence_threshold),class_days=coalesce($3,class_days),contact_name=coalesce($4,contact_name),contact_email=coalesce($5,contact_email)",
      [
        s?.checkoutRequired,
        s?.absenceThreshold,
        s?.classDays,
        backup.admin?.name,
        backup.admin?.email || null,
      ],
    );
  }
  await audit("migration.complete", batch);
  return { id: batch, report, alreadyImported: false };
}
