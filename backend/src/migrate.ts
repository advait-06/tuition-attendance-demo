import { migrate } from "./schema.js";
import { pool, password } from "./db.js";
if (password() === password(true)) throw Error("Use distinct passwords");
await migrate(pool(true), password());
