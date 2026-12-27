import { build } from "../build.mjs";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
const dir = await mkdtemp(join(tmpdir(), "tuition-cloud-"));
const api = "https://demo123.execute-api.ap-south-1.amazonaws.com",
  domain = "https://sample.auth.ap-south-1.amazoncognito.com",
  host = "https://example.test";
const dest = pathToFileURL(dir + "/");
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await assert.rejects(build(dest, true, {}), /public Amplify variables/);
  await build(dest, true, {
    PUBLIC_API_ORIGIN: api,
    PUBLIC_COGNITO_DOMAIN: domain,
    PUBLIC_COGNITO_CLIENT_ID: "exampleclient",
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const calls = [];
  await page.route("**/*", async (route) => {
    const req = route.request(),
      u = new URL(req.url()),
      path = u.pathname;
    const headers = {
      "Access-Control-Allow-Origin": host,
      "Access-Control-Allow-Headers":
        "authorization,content-type,x-institute-id",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    };
    if (req.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    if (u.origin === host) {
      const file = path === "/login/" ? "login/index.html" : path.slice(1);
      if (
        ![
          "login/index.html",
          "login/auth.js",
          "index.html",
          "shared.js",
          "face.js",
          "staff-face.js",
          "vendor/face-api.js",
        ].includes(file)
      )
        return route.abort();
      return route.fulfill({ path: join(dir, file) });
    }
    if (u.origin === domain && path === "/oauth2/authorize") {
      const callback = u.searchParams.get("redirect_uri");
      assert.equal(callback, host + "/login/");
      return route.fulfill({
        status: 302,
        headers: {
          location:
            callback + "?code=test&state=" + u.searchParams.get("state"),
        },
      });
    }
    if (u.origin === domain && path === "/oauth2/token")
      return route.fulfill({ headers, json: { access_token: "testuser" } });
    if (u.origin === api) {
      assert.equal(req.headers().authorization, "Bearer testuser");
      calls.push(path);
      const member = {
        role: "admin",
        instituteId: "example",
        name: "Demo",
        displayName: "Example",
      };
      const json = path.endsWith("institutes")
        ? [member]
        : path.endsWith("/me")
          ? member
          : path.endsWith("settings")
            ? { timezone: "Asia/Kolkata", today: "2026-01-01" }
            : [];
      return route.fulfill({ headers, json });
    }
    return route.abort();
  });
  await page.goto(host + "/index.html");
  await page.click("#sign");
  await page.locator("[role=status]", { hasText: "Synced" }).waitFor();
  assert.equal(page.url(), host + "/index.html");
  assert.ok(calls.includes("/api/v1/attendance"));
  assert.ok((await readFile(join(dir, "kiosk.js"), "utf8")).includes(api));
  console.log(
    "Amplify static build, PKCE redirect and cross-origin requests passed offline",
  );
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}
