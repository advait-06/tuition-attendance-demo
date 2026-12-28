// Keep only the access token for the current tab, never a refresh token.
export async function browser(
  domain,
  client_id,
  apiOrigin = "",
  callback = "/login",
) {
  const redirect_uri = location.origin + callback,
    status = document.getElementById("status");
  const encode = (b) =>
    btoa(String.fromCharCode(...b))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
  const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
  document.getElementById("sign").onclick = async () => {
    const state = random(),
      verifier = random();
    sessionStorage.setItem(
      "pkce",
      JSON.stringify({
        state,
        verifier,
        invitation: document.getElementById("invite").value.trim(),
      }),
    );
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
  document.getElementById("out").onclick = () => {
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
    document.getElementById("out").click();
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
        code: params.get("code"),
        code_verifier: stored.verifier,
      }),
    });
    if (!response.ok) throw Error();
    const { access_token, id_token } = await response.json();
    if (stored.invitation) {
      const accepted = await fetch(apiOrigin + "/api/v1/members/accept", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + access_token,
        },
        body: JSON.stringify({ code: stored.invitation, idToken: id_token }),
      });
      if (!accepted.ok) {
        status.textContent =
          "Invitation could not be accepted. Check the verified email and code. If already joined, sign in without a code.";
        return;
      }
      sessionStorage.setItem(
        "classroom.institute",
        (await accepted.json()).institute,
      );
    }
    const result = await fetch(apiOrigin + "/api/v1/me/institutes", {
      headers: { Authorization: "Bearer " + access_token },
    });
    if (!result.ok) throw Error();
    const institutes = await result.json();
    if (!institutes.length) {
      status.textContent =
        "No active institutes. Enter an invitation code and sign in again or contact your administrator.";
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
