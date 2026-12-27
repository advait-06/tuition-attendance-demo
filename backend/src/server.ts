import { frontend } from "./frontend.js";
import { pool } from "./db.js";
import { cognito } from "./auth.js";
import { api } from "./api.js";
const db = pool();
const app = api(db, cognito());
frontend(app, process.env.CONTAINER_MODE === "1" ? "/frontend" : "../dist");
app.addHook("onClose", async () => db.end());
await app.listen({
  port: Number(process.env.PORT || 3100),
  host: process.env.CONTAINER_MODE === "1" ? "0.0.0.0" : "127.0.0.1",
});
