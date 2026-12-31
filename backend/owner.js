const get = (id) => document.getElementById(id),
  token = location.hash.slice(1),
  notice = document.querySelector("aside");
history.replaceState(null, "", "/");
function clearCode() {
  notice.hidden = true;
  document.querySelector("code").textContent = "";
}
get("hide").onclick = clearCode;
const make = (tag, text) => {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
};
function button(parent, label, fn) {
  const el = make("button", label);
  el.onclick = fn;
  parent.append(el);
}
function row(parent, text) {
  const r = make("article", "");
  r.append(make("span", text));
  parent.append(r);
  return r;
}
function render({ schools, staff, requests }) {
  get("requests").textContent = requests.length ? "" : "No pending requests";
  for (const r of requests) {
    const el = row(
      get("requests"),
      (r.email
        ? [r.institute, r.administrator, r.email].join(" · ")
        : "Awaiting submission") +
        "\nExpires " +
        new Date(r.expires).toLocaleString(),
    );
    if (r.email)
      button(el, "Review & approve", () => {
        const verified = prompt(
          "Confirm authority for " +
            r.institute +
            ". Enter the independently verified administrator email.",
        );
        if (verified?.trim().toLowerCase() === r.email)
          run({ op: "approve", id: r.id, email: r.email });
        else if (verified) alert("Email mismatch. No changes made.");
      });
  }
  get("schools").replaceChildren();
  for (const s of schools) {
    const section = make("section", ""),
      head = make("header", "");
    head.append(make("h2", s.name + (s.active ? "" : " · Inactive")));
    section.append(head);
    get("schools").append(section);
    if (s.active)
      button(head, "Add teacher", () => {
        const name = prompt("Teacher name for " + s.name)?.trim();
        if (!name) return;
        const email = prompt("Verified teacher email")?.trim();
        if (
          email &&
          confirm("Grant teacher access to " + email + " at " + s.name + "?")
        )
          run({ op: "teacher", id: s.id, email, name });
      });
    for (const a of staff.filter((a) => a.school === s.id)) {
      const info =
        !a.enabled || !a.active
          ? "Suspended"
          : a.ready
            ? "Active"
            : Date.parse(a.deadline) > Date.now()
              ? "Awaiting activation"
              : "Activation expired";
      const el = row(
        section,
        a.name + " · " + a.role + " · " + info + "\n" + a.email,
      );
      const target = { id: s.id, email: a.email };
      if (a.enabled && a.active)
        button(el, a.ready ? "Reset password" : "Reissue activation", () => {
          if (
            confirm(
              "Verified the account holder? This invalidates the current password, activation and all sessions for " +
                a.email +
                " across ALL institutes. Proceed?",
            )
          )
            run({ ...target, op: "reset" });
        });
      if (a.enabled && a.role === "teacher")
        button(el, a.active ? "Suspend" : "Restore", () => {
          if (
            confirm(
              (a.active
                ? "Suspend access and end all login sessions"
                : "Restore access") +
                " for " +
                a.email +
                " at " +
                s.name +
                "?",
            )
          )
            run({ ...target, op: "access", enable: !a.active });
        });
    }
  }
}
let busy = false;
async function api(body) {
  const r = await fetch("/manage", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "Reopen the owner console.");
  return data;
}
async function run(body) {
  if (busy) return;
  if (
    !notice.hidden &&
    !confirm("Have you saved the previous code? It will disappear.")
  )
    return;
  clearCode();
  busy = true;
  get("status").textContent = "Working…";
  try {
    const result = await api(body);
    if (result.code) {
      notice.hidden = false;
      get("label").textContent =
        body.op === "invite"
          ? "Single-use signup code · 7 days"
          : "Activation for " + body.email + " · 24 hours";
      document.querySelector("code").textContent = result.code;
      notice.scrollIntoView();
    }
    render(body.op === "list" ? result : await api({ op: "list" }));
    get("status").textContent =
      "Up to date · " + new Date().toLocaleTimeString();
  } catch (e) {
    get("status").textContent = e.message + " Check status before retrying.";
  } finally {
    busy = false;
  }
}
get("refresh").onclick = () => run({ op: "list" });
get("invite").onclick = () => run({ op: "invite" });
setTimeout(() => {
  document.querySelector("main").textContent =
    "Session ended. Reopen the owner console.";
}, 900000);
run({ op: "list" });
