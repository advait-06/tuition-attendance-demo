export const staffPage = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Classroom · Staff sign-in</title>
<style>*{box-sizing:border-box}body{background:#f4f7f7;color:#172630;font:16px/1.5 system-ui;margin:0}main{max-width:28rem;margin:6vh auto;padding:1.6rem;background:white;border-radius:16px}strong{color:#226450}h1{font-size:1.65rem}label,button,details{display:block;margin:1rem 0}input,button{width:100%;padding:.75rem;font:inherit;border:1px solid #bccaca;border-radius:8px}button{background:#226450;color:white;cursor:pointer}summary{cursor:pointer}p{font-size:.92rem}</style>
<main><strong>Classroom · Preview</strong><h1>Staff sign-in</h1><form method="post">
<label>Verified email<input id="email" type="email" required autocomplete="username"></label>
<label>Password<input id="password" type="password" minlength="15" maxlength="128" required autocomplete="current-password"></label>
<label>Authenticator code<input id="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required></label>
<details><summary>First sign-in or teacher invitation</summary><p>For a new account, choose a password of at least 15 characters above. Add your setup key to your authenticator app and enter the activation code below.</p>
<label>Activation code<input id="activation" type="password" autocomplete="off" maxlength="43"></label>
<label>Teacher invitation<input id="invite" type="password" autocomplete="off" maxlength="43"></label></details>
<button>Sign in</button></form><p role="status"></p><p>For enrollment or a lost authenticator, contact your administrator.</p><hr><details id="newInstitute"><summary>Set up a new institute</summary>
<p>Use the private setup code from your service provider. Your details will be reviewed before access is granted. Do not enter any student names or biometric data.</p>
<form id="setup" method="post">
<label>Institute setup code<input id="ticket" required type="password" autocomplete="off" minlength="43" maxlength="43"></label>
<label>Institute name<input id="school" required maxlength="100" autocomplete="organization"></label>
<label>Administrator name<input id="person" required maxlength="100" autocomplete="name"></label>
<label>Administrator email<input id="contact" required type="email" maxlength="254" autocomplete="email"></label>
<p>Optional details for capacity planning</p>
<label>Approximate student count<input id="students" type="number" min="1" max="1000000"></label>
<label>Daily operating hours<input id="hours" type="number" min="0.25" max="24" step="0.25"></label>
<label>Number of kiosks<input id="kiosks" type="number" min="0" max="10000"></label>
<button>Submit for review</button></form><p id="setupResult" aria-live="polite"></p></details>
</main><script src="/auth.js"></script></html>`;
export async function staffBrowser() {
  let client;
  const get = (id) => document.getElementById(id),
    form = document.querySelector("form"),
    status = document.querySelector("[role=status]"),
    button = document.querySelector("button");
  const post = (url, data, staff = false) =>
    fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(staff ? { Authorization: "Bearer " + client } : {}),
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(16000),
    });
  sessionStorage.removeItem("classroom.access");
  button.disabled = true;
  if (new URLSearchParams(location.search).has("logout")) {
    try {
      if (!(await post("/api/staff/logout", {})).ok) throw Error();
      history.replaceState({}, "", "/login");
      status.textContent = "Signed out.";
    } catch {
      status.textContent =
        "Sign-out unconfirmed. Reconnect and reload this page.";
      return;
    }
  }
  const setup = get("setup"),
    feedback = get("setupResult");
  const registration = location.hash === "#setup";
  if (registration) {
    get("newInstitute").open = true;
    get("newInstitute").scrollIntoView();
  }
  setup.onsubmit = async (event) => {
    event.preventDefault();
    const send = setup.querySelector("button");
    send.disabled = true;
    feedback.textContent = "Submitting…";
    const number = (id) =>
      get(id).value === "" ? undefined : get(id).valueAsNumber;
    try {
      const result = await post("/api/staff/setup", {
        ticket: get("ticket").value.trim(),
        school: get("school").value.trim(),
        person: get("person").value.trim(),
        email: get("contact").value.trim(),
        students: number("students"),
        hours: number("hours"),
        kiosks: number("kiosks"),
      });
      if (result.status === 202) {
        setup.reset();
        setup.hidden = true;
        feedback.textContent =
          "Submitted for verification. Your provider will contact you separately to finish enrollment.";
      } else {
        feedback.textContent =
          result.status === 409
            ? "This setup code is unavailable or already used. Contact your provider."
            : "Check your details and try again.";
      }
    } catch {
      feedback.textContent =
        "Submission unconfirmed. Contact your provider before retrying.";
    } finally {
      send.disabled = false;
      get("ticket").value = "";
    }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    button.disabled = true;
    try {
      status.textContent = "Verifying…";
      const r = await post("/api/staff/login", {
        email: get("email").value.trim(),
        password: get("password").value,
        code: get("code").value,
        activation: get("activation").value.trim(),
      });
      if (!r.ok) {
        status.textContent =
          r.status === 429
            ? "Please wait and retry."
            : "Sign-in failed. Check your details and use a fresh code. After five failed attempts wait 15 minutes.";
        return;
      }
      client = (await r.json()).client;
      const code = get("invite").value.trim();
      if (code) {
        const result = await post(
          "/api/v1/members/accept",
          { code, idToken: "staff-session" },
          true,
        );
        if (!result.ok) {
          await post("/api/staff/logout", {});
          status.textContent =
            "Invitation unavailable. Check the email and invitation. If already enrolled, sign in without the invitation.";
          return;
        }
        sessionStorage.setItem(
          "classroom.institute",
          (await result.json()).institute,
        );
      }
      sessionStorage.setItem("classroom.access", client);
      const dest = sessionStorage.getItem("classroom.return");
      location.replace(
        ["/admin.html", "/migration.html"].includes(dest)
          ? dest
          : "/index.html",
      );
    } catch {
      status.textContent =
        "Connection interrupted. Check your network and retry with a fresh code.";
    } finally {
      button.disabled = false;
      get("password").value = get("code").value = get("activation").value = "";
    }
  };
  button.disabled = false;
}
