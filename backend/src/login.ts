import type { FastifyInstance } from "fastify";
export function login(app: FastifyInstance) {
  const domain = process.env.COGNITO_DOMAIN,
    client = process.env.COGNITO_CLIENT_ID;
  if (
    !domain ||
    !client ||
    !/^https:\/\/[a-z0-9.-]+$/.test(domain) ||
    !/^[a-z0-9]+$/i.test(client)
  ) {
    app.get("/login", async (_, reply) =>
      reply
        .type("text/html")
        .send(
          "<!doctype html><title>Classroom</title><h1>Classroom</h1><p>Sign-in is not configured. Ask your administrator to configure Cognito. Browser records remain unchanged.</p>",
        ),
    );
    return;
  }
  app.get("/login", async (_, reply) =>
    reply
      .header(
        "Content-Security-Policy",
        "default-src 'none'; script-src 'self'; connect-src 'self' " +
          domain +
          "; frame-ancestors 'none'",
      )
      .header("Referrer-Policy", "no-referrer")
      .type("text/html")
      .send(
        '<!doctype html><title>Classroom sign in</title><h1>Classroom</h1><p id="status">Sign in to view your institutes.</p><button id="sign">Sign in</button> <button id="out">Sign out</button><script src="/auth.js"></script>',
      ),
  );
  app.get("/auth.js", async (_, reply) =>
    reply
      .type("text/javascript")
      .send(`(${browser.toString()})("${domain}","${client}")`),
  );
}
// Keep only the access token for the current tab, never a refresh token.
async function browser(domain: string, client_id: string) {
  const redirect_uri = location.origin + "/login",
    status = document.getElementById("status")!;
  const encode = (b: Uint8Array) =>
    btoa(String.fromCharCode(...b))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
  const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
  document.getElementById("sign")!.onclick = async () => {
    const state = random(),
      verifier = random();
    sessionStorage.setItem("pkce", JSON.stringify({ state, verifier }));
    const code_challenge = encode(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(verifier),
        ),
      ),
    );
    location.assign(
      domain +
        "/oauth2/authorize?" +
        new URLSearchParams({
          client_id,
          redirect_uri,
          state,
          code_challenge,
          code_challenge_method: "S256",
          response_type: "code",
          scope: "openid email",
        }),
    );
  };
  document.getElementById("out")!.onclick = () => {
    sessionStorage.removeItem("pkce");
    location.replace(
      domain +
        "/logout?" +
        new URLSearchParams({ client_id, logout_uri: redirect_uri }),
    );
  };
  const params = new URLSearchParams(location.search);
  sessionStorage.removeItem("classroom.access");
  if (params.has("logout")) {
    document.getElementById("out")!.click();
    return;
  }
  if (!location.search) return;
  history.replaceState({}, "", redirect_uri);
  try {
    const stored = JSON.parse(sessionStorage.getItem("pkce") || "null");
    sessionStorage.removeItem("pkce");
    if (!stored || params.get("state") !== stored.state || !params.get("code"))
      throw Error();
    const response = await fetch(domain + "/oauth2/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id,
        redirect_uri,
        code: params.get("code")!,
        code_verifier: stored.verifier,
      }),
    });
    if (!response.ok) throw Error();
    const { access_token } = await response.json();
    const result = await fetch("/api/v1/me/institutes", {
      headers: { Authorization: "Bearer " + access_token },
    });
    if (!result.ok) throw Error();
    const institutes = await result.json();
    if (!institutes.length) {
      status.textContent = "No active institutes";
      return;
    }
    sessionStorage.setItem("classroom.access", access_token);
    location.replace(
      sessionStorage.getItem("classroom.return") === "/migration.html"
        ? "/migration.html"
        : sessionStorage.getItem("classroom.return") === "/admin.html"
          ? "/admin.html"
          : "/index.html",
    );
  } catch {
    status.textContent = "Sign-in failed. Please retry.";
  }
}
