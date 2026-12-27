import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { need, Problem } from "./api.js";
const short = z.string().trim().min(1).max(100);
const id = z
  .union([z.string().trim().min(1).max(160), z.int()])
  .transform(String);
const date = z.iso.date();
const iso = z.iso.datetime({ offset: true });
const createdAt = iso.optional();
const actor = z.string().max(254).optional();
const event = z.strictObject({
  type: z.enum(["checkIn", "checkOut"]),
  at: z.union([iso, z.literal("")]).optional(),
  time: z.string().max(32).optional(),
  method: z.enum(["manual", "admin", "camera"]).optional(),
  by: actor,
});
const student = z.strictObject({
  id,
  name: short,
  cls: short,
  active: z.boolean().default(true),
  createdAt,
  rollNumber: z.string().trim().max(50).default(""),
  guardianName: z.string().max(100).default(""),
  guardianPhone: z.string().max(40).default(""),
});
const record = z.strictObject({
  id: id.optional(),
  studentId: id,
  date,
  cls: short.optional(),
  status: z.enum(["Present", "Late", "Absent"]),
  events: z.array(event).max(128).optional(),
  time: event.shape.time,
  checkedOutTime: event.shape.time,
  checkedInAt: event.shape.at,
  checkedOutAt: event.shape.at,
  by: actor,
  checkedOutBy: actor,
});
const plan = z.strictObject({
  id: id.optional(),
  studentId: id,
  startDate: date,
  endDate: date,
  note: z.string().max(160).default(""),
  createdAt,
});
const settings = z.strictObject({
  checkoutRequired: z.boolean().optional(),
  absenceThreshold: z.int().min(1).max(366).optional(),
  classDays: z
    .array(z.int().min(0).max(6))
    .min(1)
    .max(7)
    .refine((v) => new Set(v).size === v.length)
    .optional(),
});
const backup = z.strictObject({
  students: z.array(student).max(10000),
  records: z.array(record).max(50000),
  plannedAbsences: z.array(plan).max(20000).default([]),
  settings: settings.optional(),
  admin: z
    .strictObject({
      name: short.optional(),
      email: z.union([z.email().max(254), z.literal("")]).optional(),
    })
    .optional(),
});
const input = z.strictObject({
  backup,
  applySettings: z.boolean().default(false),
  links: z
    .array(z.strictObject({ source: id, target: z.uuid() }))
    .max(10000)
    .default([]),
  confirmation: z.string().max(160).optional(),
  backupConfirmed: z.boolean().optional(),
});
export function parseInput(value: unknown) {
  const parsed = input.safeParse(value);
  if (!parsed.success)
    throw new Problem(
      400,
      "Check backup fields at " +
        parsed.error.issues
          .slice(0, 5)
          .map((i) => i.path.join(".") || "root")
          .join(", "),
    );
  return parsed.data;
}
export type Source = ReturnType<typeof parseInput>["backup"];
function localTime(day: string, time: string, zone: string) {
  const parts = /^(\d{1,2}):(\d\d)(?::(\d\d))?\s*([ap]m)?$/i.exec(time.trim());
  if (!parts) throw Error();
  let hour = Number(parts[1]);
  if (parts[4]) {
    if (hour < 1 || hour > 12) throw Error();
    hour = (hour % 12) + (parts[4].toLowerCase() === "pm" ? 12 : 0);
  }
  const minute = Number(parts[2]),
    second = Number(parts[3] || 0);
  if (hour > 23 || minute > 59 || second > 59) throw Error();
  return Temporal.PlainDate.from(day)
    .toPlainDateTime({ hour, minute, second })
    .toZonedDateTime(zone, { disambiguation: "reject" })
    .toInstant().epochMilliseconds;
}
export function normalize(
  r: Source["records"][number],
  zone: string,
  index: number,
) {
  const label = "Record " + (index + 1) + " (" + r.date + ")";
  const events: z.infer<typeof event>[] = [...(r.events || [])];
  if (!events.length) {
    if (r.time || r.checkedInAt)
      events.push({
        type: "checkIn",
        at: r.checkedInAt,
        time: r.time,
        by: r.by,
      });
    if (r.checkedOutTime || r.checkedOutAt)
      events.push({
        type: "checkOut",
        at: r.checkedOutAt,
        time: r.checkedOutTime,
        by: r.checkedOutBy || r.by,
      });
  }
  need(
    (r.status === "Absent") === (events.length === 0),
    400,
    label + ": inconsistent status or missing events",
  );
  let previous = -Infinity;
  const normalized = events.map((e, i) => {
    need(
      e.type === (i % 2 ? "checkOut" : "checkIn"),
      400,
      label + ": invalid event sequence",
    );
    let at: number;
    try {
      at = e.at
        ? Temporal.Instant.from(e.at).epochMilliseconds
        : localTime(r.date, e.time || "", zone);
    } catch {
      throw new Problem(400, label + ": missing, invalid or ambiguous time");
    }
    need(at >= previous, 400, label + ": events are out of order");
    previous = at;
    return {
      type: e.type,
      at: new Date(at).toISOString(),
      method: e.method === "camera" ? "camera" : "manual",
      by: e.by || r.by || "Legacy import",
      inferred: !e.at,
    };
  });
  return {
    date: r.date,
    status: r.status,
    cls: r.cls,
    studentId: r.studentId,
    events: normalized,
  };
}
