import { z } from "zod";
import type { Pool } from "pg";
export async function bootstrap(db: Pool, args: unknown) {
  const [sub, name, institute] = z
    .tuple([
      z.uuid(),
      z.string().trim().min(1).max(100),
      z.string().trim().min(1).max(100),
    ])
    .parse(args);

  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const user = (
      await c.query(
        "INSERT INTO tuition.users(cognito_sub,display_name) VALUES($1,$2) RETURNING id",
        [sub, name],
      )
    ).rows[0];
    const school = (
      await c.query(
        "INSERT INTO tuition.institutes(name) VALUES($1) RETURNING id",
        [institute],
      )
    ).rows[0];
    await c.query(
      "INSERT INTO tuition.memberships VALUES ($1,$2,'admin',true)",
      [school.id, user.id],
    );
    await c.query(
      "INSERT INTO tuition.institute_settings(institute_id) VALUES ($1)",
      [school.id],
    );
    await c.query("COMMIT");
    return { instituteId: school.id };
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally {
    c.release();
    await db.end();
  }
}
