import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { need, type Route } from "./api.js";
import { recordEvent } from "./attendance.js";

const vector = z
  .array(z.number().min(-2).max(2))
  .length(128)
  .refine((v) => Math.hypot(...v) > 0.5 && Math.hypot(...v) < 3);
const probe = z.strictObject({ descriptor: vector });
const model = "face-api-128-v1";
function key() {
  const value = process.env.FACE_KEY;
  need(
    value && /^[a-f0-9]{64}$/i.test(value),
    503,
    "Face matching unavailable",
  );
  return Buffer.from(value, "hex");
}
function encrypt(tenant: string, id: string, v: number[]) {
  const nonce = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(), nonce);
  cipher.setAAD(Buffer.from([tenant, id, model].join("/")));
  const plain = Buffer.from(Float32Array.from(v).buffer);
  try {
    return Buffer.concat([
      nonce,
      cipher.update(plain),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
  } finally {
    plain.fill(0);
  }
}
async function roster(c: PoolClient, tenant: string, v: number[]) {
  const rows = (await c.query("SELECT * FROM tuition.face_roster()")).rows;
  const distances = rows.map(({ cipher, student, model: version }) => {
    need(
      version === model && cipher.length === 540,
      503,
      "Face matching unavailable",
    );
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key(),
      cipher.subarray(0, 12),
    );
    decipher.setAAD(Buffer.from([tenant, student, model].join("/")));
    decipher.setAuthTag(cipher.subarray(-16));
    const bytes = decipher.update(cipher.subarray(12, -16));
    try {
      decipher.final();
      const distance = Math.sqrt(
        v.reduce((sum, x, i) => sum + (x - bytes.readFloatLE(4 * i)) ** 2, 0),
      );
      return { student, distance };
    } finally {
      bytes.fill(0);
    }
  });
  return distances.sort((a, b) => a.distance - b.distance);
}
async function enabled(c: PoolClient, tenant: string, exclusive = false) {
  await c.query(
    "SELECT pg_advisory_xact_lock" +
      (exclusive ? "" : "_shared") +
      "(hashtextextended($1,1))",
    [tenant],
  );
  need(
    (
      await c.query(
        "SELECT 1 FROM tuition.institute_settings WHERE face_matching_enabled",
      )
    ).rowCount,
    403,
    "Face matching disabled",
  );
}
async function match(c: PoolClient, tenant: string, v: number[]) {
  await enabled(c, tenant);
  const [first, next] = await roster(c, tenant, v);
  if (
    !first ||
    first.distance > 0.5 ||
    (next && next.distance - first.distance < 0.07)
  )
    return null;
  return first.student as string;
}
export function faces(app: FastifyInstance, db: Pool, route: Route) {
  for (const method of ["POST", "DELETE"] as const)
    route(
      method,
      "/students/:id/face-template",
      async ({ req, c, tenant, actor, audit }) => {
        const id = z
          .object({ id: z.uuid() })
          .parse(req.params)
          .id.toLowerCase();
        const data =
          method === "POST"
            ? probe
                .extend({
                  consent: z.literal(true),
                  reference: z.string().trim().min(1).max(100),
                })
                .parse(req.body)
            : null;
        if (data) await enabled(c, tenant, true);
        else
          await c.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,1))",
            [tenant],
          );
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          tenant + id,
        ]);
        const student = (
          await c.query("SELECT active FROM tuition.students WHERE id=$1", [id])
        ).rows[0];
        need(student);
        if (data) {
          need(student.active, 409, "Inactive student");
          const existing = await roster(c, tenant, data.descriptor);
          need(
            !existing.some((x) => x.student !== id && x.distance <= 0.5),
            409,
            "Possible duplicate enrollment",
          );
        }
        await c.query("SELECT tuition.set_template($1,$2,$3)", [
          id,
          data ? encrypt(tenant, id, data.descriptor) : null,
          data ? actor + ":" + data.reference : null,
        ]);
        await audit(data ? "face.enroll" : "face.withdraw", id);
        return { enrolled: !!data };
      },
      true,
    );
  route("POST", "/face-matches", async ({ req, c, tenant }) => {
    const { descriptor } = probe.parse(req.body);
    return { studentId: await match(c, tenant, descriptor) };
  });
  app.post("/api/v1/kiosks/scan", async (req) => {
    const token = req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
    need(token, 401, "Pair this kiosk");
    const { descriptor, idempotencyKey } = probe
      .extend({ idempotencyKey: z.uuid() })
      .parse(req.body);
    const c = await db.connect();
    let discard = false;
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.device',$1,true)", [
        createHash("sha256").update(token).digest("hex"),
      ]);
      const device = (await c.query("SELECT * FROM tuition.locked_device()"))
        .rows[0];
      need(device, 401, "Pair this kiosk");
      const tenant = device.tenant;
      await c.query("SELECT set_config('app.institute',$1,true)", [tenant]);
      const student = await match(c, tenant, descriptor);
      let result: object = { status: "unmatched" };
      if (student) {
        const event = await recordEvent(
          {
            c,
            tenant,
            actorLabel: device.label,
            admin: false,
            audit: async (action, target) => {
              await c.query(
                "INSERT INTO tuition.audit_logs(institute_id,device_id,action,target_id) VALUES($1,$2,$3,$4)",
                [tenant, device.device, action, target],
              );
            },
          },
          student,
          idempotencyKey,
          undefined,
          device.device,
        );
        if (event) {
          const row = (
            await c.query("SELECT name FROM tuition.students WHERE id=$1", [
              student,
            ])
          ).rows[0];
          result = {
            status: "recorded",
            name: row.name,
            type: event.type,
            at: event.at,
          };
        } else result = { status: "recent" };
      }
      await c.query("COMMIT");
      return result;
    } catch (e) {
      try {
        await c.query("ROLLBACK");
      } catch {
        discard = true;
      }
      throw e;
    } finally {
      c.release(discard);
    }
  });
}
