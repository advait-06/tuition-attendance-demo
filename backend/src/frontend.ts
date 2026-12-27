import { readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";

// Explicit allowlist. Never serve the checkout, env files or historical archives.
export function frontend(app: FastifyInstance, root: string) {
  for (const path of [
    "/",
    "/index.html",
    "/admin.html",
    "/kiosk.html",
    "/shared.js",
    "/migration.html",
    "/migration.js",
    "/face.js",
    "/staff-face.js",
    "/kiosk.js",
    "/vendor/face-api.js",
    ...[
      "face_landmark_68_model",
      "face_recognition_model",
      "tiny_face_detector_model",
    ].flatMap((name) => [
      "/models/" + name + ".bin",
      "/models/" + name + "-weights_manifest.json",
    ]),
  ]) {
    app.get(path, async (_, reply) => {
      const file = path === "/" ? "/index.html" : path;
      return reply
        .header("Cache-Control", "no-store")
        .header("Referrer-Policy", "no-referrer")
        .header("X-Frame-Options", "DENY")
        .type(
          file.endsWith(".js")
            ? "text/javascript; charset=utf-8"
            : file.endsWith(".json")
              ? "application/json"
              : file.endsWith(".bin")
                ? "application/octet-stream"
                : "text/html; charset=utf-8",
        )
        .send(await readFile(root + file));
    });
  }
}
