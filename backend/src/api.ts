import { imports } from "./imports.js";
import { faces } from "./faces.js";
import Fastify, { type FastifyRequest } from "fastify";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Pool, PoolClient } from "pg";
import type { Identity } from "./auth.js";
import { withTenant } from "./db.js";
import { attendance } from "./attendance.js";
import { login } from "./login.js";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
const text = z.string().trim().min(1).max(100);
const student = z.strictObject({
  name: text,
  cls: text,
  guardianName: z.string().max(100).optional(),
  guardianPhone: z.string().max(40).optional(),
  rollNumber: z.string().max(50).optional(),
});
const settings = z
  .strictObject({
    faceMatchingEnabled: z.boolean(),
    timezone: text,
    lateAfter: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    scheduledExit: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .nullable(),
    absenceThreshold: z.int().min(1).max(366),
    checkoutRequired: z.boolean(),
    classDays: z
      .array(z.int().min(0).max(6))
      .min(1)
      .max(7)
      .refine((a) => new Set(a).size === a.length),
    contactName: text,
    contactEmail: z.email(),
  })
  .partial();
const columns =
  'id,name,class_name AS cls,roll_number AS "rollNumber",active,created_at AS "createdAt",version';
const contact =
  ',guardian_name AS "guardianName",guardian_phone AS "guardianPhone",tuition.enrolled(id) AS "faceEnrolled"';
const bodyCode = z.string().length(43);
const directory =
  'SELECT institute_id AS "instituteId",name,user_id AS "userId",display_name AS "displayName",role FROM tuition.directory($1)';
export class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function need(
  ok: unknown,
  status = 404,
  message = "Not found",
): asserts ok {
  if (!ok) throw new Problem(status, message);
}
export interface Context {
  c: PoolClient;
  tenant: string;
  actor: string;
  actorLabel: string;
  admin: boolean;
  req: FastifyRequest;
  audit: (action: string, target?: string) => Promise<void>;
}
type Handler = (ctx: Context) => Promise<unknown>;
export function api(db: Pool, identity: Identity) {
  const app = Fastify({ bodyLimit: 65536, exposeHeadRoutes: false });
  app.addHook("onRequest", async (_, r) => {
    r.header("Cache-Control", "no-store").header(
      "X-Content-Type-Options",
      "nosniff",
    );
  });
  (identity.routes || login)(app);
  app.setErrorHandler(
    (err: Error & { code?: string; statusCode?: number }, _, res) => {
      if (err instanceof Problem)
        return res.code(err.status).send({ error: err.message });
      if (err.message === "Membership required" || err.code === "42501")
        return res.code(403).send({ error: "Forbidden" });
      if (err.code === "23505")
        return res.code(409).send({ error: "Conflict" });
      if (
        err instanceof z.ZodError ||
        err.code?.startsWith("22") ||
        ["23503", "23514"].includes(err.code || "") ||
        (err.statusCode && err.statusCode < 500)
      )
        return res.code(400).send({ error: "Invalid request" });
      return res.code(503).send({ error: "Service unavailable" });
    },
  );
  app.get("/health", async () => {
    await db.query("SELECT 1 FROM tuition.directory($1) LIMIT 0", [""]);
    return { status: "ok" };
  });
  function bearer(req: FastifyRequest) {
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
    need(token, 401, "Sign in required");
    return token;
  }
  async function subject(req: FastifyRequest) {
    const token = identity.read ? identity.read(req) : bearer(req);
    need(token, 401, "Sign in required");
    return identity.access(token).catch(() => {
      throw new Problem(401, "Invalid access token");
    });
  }
  const base = "/api/v1";
  app.get(
    base + "/me/institutes",
    async (req) => (await db.query(directory, [await subject(req)])).rows,
  );
  app.post(base + "/members/accept", async (req) => {
    const sub = await subject(req);
    const { code, idToken } = z
      .strictObject({ code: bodyCode, idToken: z.string().max(16000) })
      .parse(req.body);
    const email = await identity
      .email(identity.read ? identity.read(req) : idToken, sub)
      .catch(() => {
        throw new Problem(403, "Verified email required");
      });
    const { institute } = (
      await db.query("SELECT tuition.accept_invitation($1,$2,$3) institute", [
        sub,
        email,
        hash(code),
      ])
    ).rows[0];
    need(institute, 403, "Invitation unavailable");
    return { institute };
  });
  app.post(base + "/kiosks/pair", async (req) => {
    const { code } = z.strictObject({ code: bodyCode }).parse(req.body),
      token = secret();
    const { id } = (
      await db.query("SELECT tuition.pair_device($1,$2) id", [
        hash(code),
        hash(token),
      ])
    ).rows[0];
    need(id, 403, "Pairing unavailable");
    return { id, token };
  });
  app.get(base + "/kiosks/me", async (req) => {
    const device = (
      await db.query("SELECT * FROM tuition.kiosk_status($1)", [
        hash(bearer(req)),
      ])
    ).rows[0];
    need(device, 401, "Device unavailable");
    return device;
  });
  function route(
    method: "GET" | "POST" | "DELETE" | "PATCH",
    url: string,
    handler: Handler,
    restricted = false,
  ) {
    app.route({
      method,
      ...(url.startsWith("/migrations")
        ? {
            bodyLimit:
              (process.env.AWS_LAMBDA_FUNCTION_NAME ? 2 : 16) * 1024 * 1024,
          }
        : {}),
      url: base + url,
      handler: async (req) => {
        const sub = await subject(req);
        const rows = (await db.query(directory, [sub])).rows;
        const selected = req.headers["x-institute-id"];
        const member =
          selected === undefined && rows.length === 1
            ? rows[0]
            : rows.find((m) => m.instituteId === selected);
        need(member, 403, "Select an authorized institute");
        const tenant = member.instituteId,
          actor = member.userId;
        return withTenant(db, sub, tenant, async (c, role) => {
          const admin = role === "admin";
          need(!restricted || admin, 403, "Administrator required");
          // Staff mutations can run together but must not race a reviewed import.
          if (method !== "GET" && !url.startsWith("/migrations"))
            await c.query(
              "SELECT pg_advisory_xact_lock_shared(hashtextextended($1,2))",
              [tenant],
            );
          const audit = async (action: string, target?: string) => {
            await c.query(
              "INSERT INTO tuition.audit_logs(institute_id,actor_id,action,target_id) VALUES($1,$2,$3,$4)",
              [tenant, actor, action, target],
            );
          };
          return handler({
            c,
            actor,
            actorLabel: member.displayName,
            tenant,
            admin,
            req,
            audit,
          });
        });
      },
    });
  }
  route("GET", "/me", async ({ actor, tenant, admin, c }) => ({
    syncKey: (await c.query("SELECT tuition.sync_key() AS key")).rows[0].key,
    userId: actor,
    instituteId: tenant,
    role: admin ? "admin" : "teacher",
  }));
  route(
    "POST",
    "/members/invite",
    async ({ req, c, tenant, audit }) => {
      const { email } = z
          .strictObject({ email: z.email().max(254) })
          .parse(req.body),
        code = secret();
      await c.query(
        "INSERT INTO tuition.invitations(institute_id,email,digest,expires) VALUES($1,$2,$3,now()+interval '24 hours')",
        [tenant, email.toLowerCase(), hash(code)],
      );
      await audit("teacher.invite");
      return { code };
    },
    true,
  );
  route(
    "POST",
    "/kiosks",
    async ({ req, c, tenant, audit }) => {
      const { label } = z.strictObject({ label: text }).parse(req.body),
        code = secret(),
        id = randomUUID();
      await c.query(
        "INSERT INTO tuition.kiosk_devices(institute_id,id,label,pairing_hash,pairing_expires) VALUES($1,$2,$3,$4,now()+interval '10 minutes')",
        [tenant, id, label, hash(code)],
      );
      await audit("kiosk.register", id);
      return { id, code };
    },
    true,
  );
  route(
    "GET",
    "/kiosks",
    async ({ c }) =>
      (
        await c.query(
          "SELECT id,label,revoked_at,credential_expires FROM tuition.kiosk_devices",
        )
      ).rows,
    true,
  );
  const param = (req: FastifyRequest) =>
    z.object({ id: z.uuid() }).parse(req.params).id;
  route(
    "DELETE",
    "/kiosks/:id",
    async ({ c, req, audit }) => {
      const id = param(req);
      need(
        (
          await c.query(
            "UPDATE tuition.kiosk_devices SET revoked_at=now(),credential_hash=NULL,pairing_hash=NULL WHERE id=$1",
            [id],
          )
        ).rowCount,
      );
      await audit("kiosk.revoke", id);
      return { id };
    },
    true,
  );
  route("GET", "/students", async ({ req, c, admin }) => {
    const q = z
      .strictObject({
        search: z.string().max(100).default(""),
        limit: z.coerce.number().int().min(1).max(500).default(100),
        offset: z.coerce.number().int().nonnegative().default(0),
        archived: z.enum(["true", "false"]).default("false"),
      })
      .parse(req.query);
    return (
      await c.query(
        `SELECT ${columns}${admin ? contact : ""} FROM tuition.students WHERE (deleted_at IS NOT NULL)=$1 AND strpos(lower(name||' '||class_name||' '||coalesce(roll_number,'')),lower($2))>0 ORDER BY name,id LIMIT $3 OFFSET $4`,
        [admin && q.archived === "true", q.search, q.limit, q.offset],
      )
    ).rows;
  });
  route("GET", "/students/:id", async ({ c, req, admin }) => {
    const row = (
      await c.query(
        "SELECT " +
          columns +
          (admin ? contact : "") +
          " FROM tuition.students WHERE id=$1 AND deleted_at IS NULL",
        [param(req)],
      )
    ).rows[0];
    need(row);
    return row;
  });
  route(
    "POST",
    "/students",
    async ({ c, req, tenant, audit }) => {
      const s = student.parse(req.body);
      const row = (
        await c.query(
          "INSERT INTO tuition.students(institute_id,name,class_name,roll_number,guardian_name,guardian_phone) VALUES ($1,$2,$3,$4,$5,$6) RETURNING " +
            columns +
            contact,
          [
            tenant,
            s.name,
            s.cls,
            s.rollNumber,
            s.guardianName,
            s.guardianPhone,
          ],
        )
      ).rows[0];
      await audit("student.create", row.id);
      return row;
    },
    true,
  );
  route(
    "PATCH",
    "/students/:id",
    async ({ c, req, audit }) => {
      await c.query(
        "SELECT pg_advisory_xact_lock(hashtextextended(current_setting('app.institute') || lower($1),0))",
        [param(req)],
      );
      const s = student
        .partial()
        .extend({ version: z.int().positive(), active: z.boolean().optional() })
        .parse(req.body);
      const row = (
        await c.query(
          `UPDATE tuition.students SET name=coalesce($2,name),class_name=coalesce($3,class_name),roll_number=coalesce($4,roll_number),guardian_name=coalesce($5,guardian_name),guardian_phone=coalesce($6,guardian_phone),active=coalesce($7,active),version=version+1,updated_at=now() WHERE id=$1 AND version=$8 AND deleted_at IS NULL RETURNING ${columns + contact}`,
          [
            param(req),
            s.name,
            s.cls,
            s.rollNumber,
            s.guardianName,
            s.guardianPhone,
            s.active,
            s.version,
          ],
        )
      ).rows[0];
      need(row, 409, "Reload student");
      await audit("student.update", row.id);
      return row;
    },
    true,
  );
  for (const archive of [true, false])
    route(
      archive ? "DELETE" : "POST",
      "/students/:id" + (archive ? "" : "/restore"),
      async ({ req, c, audit }) => {
        await c.query(
          "SELECT pg_advisory_xact_lock(hashtextextended(current_setting('app.institute') || lower($1),0))",
          [param(req)],
        );
        const id = param(req);
        need(
          (
            await c.query(
              "UPDATE tuition.students SET deleted_at=CASE WHEN $2 THEN now() END,active=NOT $2,version=version+1,updated_at=now() WHERE id=$1 AND (deleted_at IS NULL)=$2",
              [id, archive],
            )
          ).rowCount,
        );
        await audit(archive ? "student.archive" : "student.restore", id);
        return { id };
      },
      true,
    );
  route(
    "PATCH",
    "/settings",
    async ({ c, req, tenant, audit }) => {
      const s = settings.parse(req.body);
      if (s.faceMatchingEnabled !== undefined)
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1))", [
          tenant,
        ]);
      if (s.timezone)
        need(
          (
            await c.query("SELECT 1 FROM pg_timezone_names WHERE name=$1", [
              s.timezone,
            ])
          ).rowCount,
          400,
          "Unknown timezone",
        );
      await c.query(
        "INSERT INTO tuition.institute_settings(institute_id) VALUES($1) ON CONFLICT DO NOTHING",
        [tenant],
      );
      await c.query(
        "UPDATE tuition.institute_settings SET scheduled_exit=CASE WHEN $9 THEN $10::time ELSE scheduled_exit END,timezone=coalesce($1,timezone),late_after=coalesce($2,late_after),absence_threshold=coalesce($3,absence_threshold),checkout_required=coalesce($4,checkout_required),class_days=coalesce($5,class_days),contact_name=coalesce($6,contact_name),contact_email=coalesce($7,contact_email),face_matching_enabled=coalesce($8,face_matching_enabled)",
        [
          s.timezone,
          s.lateAfter,
          s.absenceThreshold,
          s.checkoutRequired,
          s.classDays,
          s.contactName,
          s.contactEmail,
          s.faceMatchingEnabled,
          s.scheduledExit !== undefined,
          s.scheduledExit,
        ],
      );
      await audit("settings.update");
      return { ok: true };
    },
    true,
  );
  faces(app, db, route);
  attendance(route);
  imports(route);
  return app;
}
export type Route = (
  method: "GET" | "POST" | "DELETE" | "PATCH",
  url: string,
  handler: Handler,
  restricted?: boolean,
) => void;
