import { pool } from "./db.js";
import { cognito } from "./auth.js";
import { api } from "./api.js";
const db = pool();
const app = api(db, cognito());
app.addHook("onClose", async () => db.end());
await app.listen({
  port: Number(process.env.PORT || 3100),
  host: process.env.CONTAINER_MODE === "1" ? "0.0.0.0" : "127.0.0.1",
});
