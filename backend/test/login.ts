import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chromium } from "playwright-core";
import Fastify from "fastify";
import { login } from "../src/login.js";

test("standalone login uses PKCE and clears callback URL", async () => {
  process.env.COGNITO_DOMAIN = "https://auth.test";
  process.env.COGNITO_CLIENT_ID = "example";
  const app = Fastify();
  login(app);
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    let challenge = "",
      verifier = "";
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (
        url.origin === "https://app.test" &&
        ["/login", "/auth.js"].includes(url.pathname)
      ) {
        const result = await app.inject(url.pathname);
        return route.fulfill({
          contentType: String(result.headers["content-type"]),
          headers: {
            "Content-Security-Policy": String(
              result.headers["content-security-policy"] || "",
            ),
          },
          body: result.body,
        });
      }
      if (url.pathname === "/oauth2/authorize") {
        challenge = url.searchParams.get("code_challenge") || "";
        return route.fulfill({
          status: 302,
          headers: {
            location:
              "https://app.test/login?code=example&state=" +
              url.searchParams.get("state"),
          },
        });
      }
      if (url.pathname === "/oauth2/token") {
        verifier =
          new URLSearchParams(req.postData() || "").get("code_verifier") || "";
        return route.fulfill({
          headers: { "Access-Control-Allow-Origin": "https://app.test" },
          json: { access_token: "example" },
        });
      }
      if (
        url.pathname === "/api/v1/me/institutes" &&
        req.headers().authorization === "Bearer example"
      )
        return route.fulfill({ json: [{ name: "Demo School" }] });
      if (url.pathname === "/index.html")
        return route.fulfill({ contentType: "text/html", body: "Demo School" });
      return route.abort();
    });
    await page.goto("https://app.test/login");
    await page.click("#sign");
    await page.getByText("Demo School").waitFor();
    assert.ok(verifier.length >= 43);
    assert.equal(
      createHash("sha256").update(verifier).digest("base64url"),
      challenge,
    );
    assert.equal(page.url(), "https://app.test/index.html");
    await page.goto("https://app.test/login?code=wrong&state=wrong");
    await page.getByText("Sign-in failed. Please retry.").waitFor();
  } finally {
    await browser.close();
    await app.close();
  }
});
