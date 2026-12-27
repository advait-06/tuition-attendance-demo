import { z } from "zod";
import { database, credentials } from "./cloud.js";
import { bootstrap } from "./provision.js";
import { migrate } from "./schema.js";
const operations = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("migrate") }),
  z.strictObject({
    operation: z.literal("onboard"),
    sub: z.uuid(),
    name: z.string().min(1).max(100),
    institute: z.string().min(1).max(100),
  }),
]);
export async function handler(event: unknown) {
  try {
    const task = operations.parse(event);
    if (task.operation === "onboard")
      return await bootstrap(await database(true), [
        task.sub,
        task.name,
        task.institute,
      ]);
    const runtime = await credentials();
    await migrate(await database(true), runtime.password);
    const check = await database();
    try {
      await check.query("SELECT 1 FROM tuition.students LIMIT 0");
    } finally {
      await check.end();
    }
    return { migrated: true };
  } catch (e) {
    const code = (e as { code?: string })?.code;
    throw Error(
      "Operator failed " +
        (code && /^[A-Z0-9]{5}$/.test(code)
          ? code
          : "check inputs or database configuration"),
    );
  }
}
