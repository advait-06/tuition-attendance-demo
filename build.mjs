import { fileURLToPath } from "node:url";
import { cp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { browser } from "./backend/src/browser.js";

export async function build(output, cloud = false, env = process.env) {
  const {
    PUBLIC_API_ORIGIN: api,
    PUBLIC_COGNITO_DOMAIN: domain,
    PUBLIC_COGNITO_CLIENT_ID: client,
  } = env;
  if (
    cloud &&
    (!/^https:\/\/[a-z0-9]+\.execute-api\.ap-south-1\.amazonaws\.com$/.test(
      api || "",
    ) ||
      !/^https:\/\/[a-z0-9-]+\.auth\.ap-south-1\.amazoncognito\.com$/.test(
        domain || "",
      ) ||
      !/^[a-zA-Z0-9]{6,128}$/.test(client || ""))
  )
    throw Error(
      "Set the three public Amplify variables using the Mumbai CDK outputs",
    );
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  for (const path of [
    "index.html",
    "admin.html",
    "kiosk.html",
    "shared.js",
    "migration.html",
    "migration.js",
    "face.js",
    "kiosk.js",
    "staff-face.js",
    "models",
    "vendor",
  ]) {
    const file = new URL(path, output);
    await cp(new URL(path, import.meta.url), file, { recursive: true });
    if (!cloud) continue;
    if (["shared.js", "kiosk.js"].includes(path)) {
      const js = await readFile(file, "utf8");
      await writeFile(
        file,
        "globalThis.CLASSROOM_API=" +
          JSON.stringify(api) +
          ";\n" +
          js
            .replaceAll('"/login"', '"/login/"')
            .replaceAll('"/login?', '"/login/?'),
      );
    }
    if (path === "kiosk.html")
      await writeFile(
        file,
        (await readFile(file, "utf8")).replace(
          'href="/login"',
          'href="/login/"',
        ),
      );
  }
  if (!cloud) return;
  await mkdir(new URL("login/", output));
  await writeFile(
    new URL("login/index.html", output),
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; connect-src ${api} ${domain}; base-uri 'none'; form-action 'none'"><title>Classroom sign in</title></head><body><main><h1>Classroom</h1><p id="status">Sign in to view your institutes.</p><p><label>Teacher invitation code (optional) <input id="invite" type="password" autocomplete="off" maxlength="43"></label></p><button id="sign">Sign in</button> <button id="out">Sign out</button></main><script src="/login/auth.js"></script></body></html>`,
  );
  await writeFile(
    new URL("login/auth.js", output),
    `(${browser.toString()})(${JSON.stringify(domain)},${JSON.stringify(client)},${JSON.stringify(api)},"/login/")`,
  );
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  await build(
    new URL("./dist/", import.meta.url),
    process.argv.includes("--amplify"),
  );
