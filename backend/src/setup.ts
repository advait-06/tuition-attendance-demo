import type { FastifyInstance } from "fastify";
import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^<>\p{Cc}]+$/u);
const setup = z.strictObject({
  ticket: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
  school: name,
  person: name,
  email: z.email().max(254).toLowerCase(),
  students: z.number().int().min(1).max(1000000).optional(),
  hours: z.number().positive().max(24).optional(),
  kiosks: z.number().int().min(0).max(10000).optional(),
});
export function setupRoutes(app: FastifyInstance, db: Pool, origin: string) {
  app.post("/api/staff/setup", { bodyLimit: 2048 }, async (req, r) => {
    if (req.headers.origin !== origin) return r.code(403).send({});
    const s = setup.parse(req.body);
    const result = await db.query(
      "SELECT tuition.submit_setup($1,$2,$3,$4,$5,$6,$7) AS accepted",
      [
        createHash("sha256").update(s.ticket).digest("hex"),
        s.school,
        s.person,
        s.email,
        s.students,
        s.hours,
        s.kiosks,
      ],
    );
    if (!result.rows[0]?.accepted) return r.code(409).send({});
    return r.code(202).send({ status: "pending" });
  });
}
