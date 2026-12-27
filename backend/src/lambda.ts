import adapter from "@fastify/aws-lambda";
import { api } from "./api.js";
import { cognito } from "./auth.js";
import { database, secret, required } from "./cloud.js";
import type { FastifyInstance } from "fastify";

export function gateway(app: FastifyInstance) {
  return adapter(app, {
    decorateRequest: false,
    callbackWaitsForEmptyEventLoop: false,
    parseCommaSeparatedQueryParams: false,
  });
}
async function init() {
  required("COGNITO_USER_POOL_ID");
  required("COGNITO_CLIENT_ID");
  const [face, preview] = await Promise.all([
    secret("BIOMETRIC_SECRET"),
    secret("PREVIEW_SECRET"),
  ]);
  if (face.length < 32 || preview.length < 32) throw Error("Missing keys");
  process.env.FACE_KEY = Buffer.from(face).toString("hex");
  process.env.PREVIEW_KEY = preview;
  const db = await database();
  const app = api(db, cognito());
  const proxy = gateway(app);
  await app.ready();
  return { proxy, app, db, until: Date.now() + 300000 };
}
let cached: Awaited<ReturnType<typeof init>> | undefined;
export async function handler(...args: Parameters<ReturnType<typeof gateway>>) {
  try {
    if (!cached || Date.now() > cached.until) {
      const previous = cached;
      cached = undefined;
      if (previous) {
        await previous.app.close();
        await previous.db.end();
      }
      cached = await init();
    }
    return await cached.proxy(...args);
  } catch {
    return {
      statusCode: 503,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
      },
      body: '{"error":"Service unavailable"}',
    };
  }
}
