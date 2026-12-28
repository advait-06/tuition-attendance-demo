// Same-origin API. Never fall back to browser data after a failed request.
window.AttendanceStore = (() => {
  sessionStorage.setItem("classroom.return", location.pathname);
  const token = sessionStorage.getItem("classroom.access");
  let historyRows = [],
    historyDay,
    historyZone;
  let member,
    refreshPage,
    revision = 0,
    busy = false,
    ready = false,
    blocked = false;
  const bar = document.createElement("div");
  bar.style.cssText =
    "display:flex;gap:12px;align-items:center;flex-wrap:wrap;font:13px system-ui;padding:10px 14px;background:#edf5f1;color:#194d41;border-radius:12px;margin:10px 0";
  bar.innerHTML =
    '<strong></strong><select aria-label="Institute" hidden></select><span role="status" style="flex:1">Loading institute…</span><button type="button">Refresh</button><a href="/login">Sign out</a>';
  const status = bar.querySelector("span"),
    selector = bar.querySelector("select"),
    button = bar.querySelector("button");
  const root = document.querySelector("main");
  const surface = document.querySelector(".shell") || root;
  surface.inert = true;
  root.prepend(bar);
  // Keep login and retry reachable before the first successful load.
  function lock(value) {
    surface.inert = false;
    for (const node of [
      ...root.children,
      ...document.querySelectorAll("aside,.modal-bg"),
    ])
      if (node !== bar) node.inert = value;
  }
  lock(true);
  const session = new BroadcastChannel("classroom.logout");
  function clear() {
    sessionStorage.removeItem("classroom.access");
    sessionStorage.removeItem("classroom.institute");
  }
  function signOut() {
    clear();
    session.postMessage("logout");
    location.replace("/login?logout=1");
  }
  bar.querySelector("a").onclick = (e) => {
    e.preventDefault();
    signOut();
  };
  session.onmessage = () => {
    clear();
    location.replace("/login");
  };
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
  function message(msg, bad = false) {
    status.textContent = msg;
    status.style.color = bad ? "#a52c23" : "";
  }
  function fail(e) {
    message(e.message, true);
  }
  async function request(path, method = "GET", data) {
    if (!token) {
      location.replace("/login");
      throw Error("Sign in required");
    }
    const headers = { Authorization: "Bearer " + token };
    if (member) headers["X-Institute-Id"] = member.instituteId;
    if (data) headers["Content-Type"] = "application/json";
    let r;
    try {
      r = await fetch((globalThis.CLASSROOM_API || "") + "/api/v1" + path, {
        method,
        headers,
        body: data ? JSON.stringify(data) : undefined,
        cache: "no-store",
        signal: AbortSignal.timeout(
          path.startsWith("/migrations") ? 120000 : 12000,
        ),
      });
    } catch {
      throw Object.assign(
        Error(
          method === "GET"
            ? "Connection lost. Refresh to reconnect."
            : "Save unconfirmed. Refresh before retrying.",
        ),
        { retry: true },
      );
    }
    if (r.status === 401) {
      clear();
      location.replace("/login");
      throw Error("Session expired");
    }
    if (r.status === 403 && method === "GET") {
      clear();
      location.replace("/login");
      throw Error("Access changed");
    }
    if (!r.ok) {
      const error = (await r.json().catch(() => ({}))).error;
      throw Object.assign(
        Error(
          r.status === 409 &&
            !path.startsWith("/migrations") &&
            !path.endsWith("/face-template")
            ? "Record changed. Review the latest data before retrying."
            : error || "Unable to reach the attendance service.",
        ),
        { retry: r.status >= 500 },
      );
    }
    return r.json();
  }
  async function pages(path) {
    const rows = [];
    for (;;) {
      const part = await request(
        path +
          (path.includes("?") ? "&" : "?") +
          "limit=500&offset=" +
          rows.length,
      );
      rows.push(...part);
      if (part.length < 500) return rows;
    }
  }
  async function directory() {
    const choices = await request("/me/institutes");
    if (!choices.length)
      throw Error("No active institute. Contact your administrator.");
    const selected =
      choices.find(
        (m) => m.instituteId === sessionStorage.getItem("classroom.institute"),
      ) || (choices.length === 1 ? choices[0] : null);
    selector.replaceChildren(
      new Option("Select institute", ""),
      ...choices.map((m) => new Option(m.name, m.instituteId)),
    );
    selector.hidden = choices.length < 2;
    selector.onchange = () => {
      if (selector.value) {
        sessionStorage.setItem("classroom.institute", selector.value);
        location.reload();
      }
    };
    if (!selected) throw Error("Choose an institute to continue.");
    member = selected;
    selector.value = member.instituteId;
    bar.querySelector("strong").textContent = member.name + " · " + member.role;
    if (member.role !== "admin") {
      document
        .querySelectorAll(
          '[onclick="openAdmin()"],[onclick="openStudents()"],#studentModal,#adminModal',
        )
        .forEach((n) => (n.style.display = "none"));
      document
        .getElementById("saveSettings")
        ?.closest("section")
        ?.style.setProperty("display", "none");
    }
  }
  function format(rows, settings) {
    const fmt = new Intl.DateTimeFormat("en-IN", {
      timeZone: settings.timezone,
      hour: "numeric",
      minute: "2-digit",
    });
    const time = (t) => (t ? fmt.format(new Date(t)) : "");
    return rows
      .map((r) => {
        const events = (r.events || []).map((e) => ({
          ...e,
          time: time(e.at),
        }));
        return {
          ...r,
          events,
          time: time(r.firstCheckIn),
          checkedOutTime: time(r.lastCheckOut),
          by: events[0]?.by || "—",
        };
      })
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          String(a.firstCheckIn).localeCompare(String(b.firstCheckIn)),
      );
  }
  async function report(start, end, settings) {
    return format(
      await pages("/reports?start=" + start + "&end=" + end),
      settings,
    );
  }
  let lastSyncKey,
    lastFullSync = 0;
  async function refresh(poll = false) {
    if (busy || !refreshPage) return;
    const seq = ++revision;
    try {
      if (!member) await directory();
      if (document.getElementById("migration")) {
        const who = await request("/me");
        if (who.role !== "admin") {
          location.replace("/admin.html");
          return;
        }
        refreshPage(member);
        ready = true;
        blocked = false;
        lock(false);
        message("Administrator verified");
        return;
      }
      const dashboard = !!document.getElementById("daily");
      // Read before the data so concurrent commits cause another refresh.
      const who = await request("/me");
      if (seq !== revision) return;
      if (who.role !== member.role || who.instituteId !== member.instituteId) {
        location.reload();
        return;
      }
      const unchanged = who.syncKey && who.syncKey === lastSyncKey;
      if (
        poll === true &&
        ready &&
        !blocked &&
        unchanged &&
        performance.now() - lastFullSync < 300000
      ) {
        message("Synced · " + new Date().toLocaleTimeString());
        return;
      }
      const [settings, students, plans, alerts] = await Promise.all([
        request("/settings"),
        pages("/students"),
        dashboard ? request("/planned-absences") : [],
        dashboard ? request("/alerts/absences") : [],
      ]);
      const chosen = document.getElementById("day");
      const date =
        chosen && chosen.dataset.manual === "yes" && chosen.value
          ? chosen.value
          : settings.today;
      // Scheduled polls only replace today's events. A user refresh or focus
      // also reconciles historical corrections. Reload all at institute midnight.
      const recentOnly =
        poll === true &&
        historyDay === date &&
        historyZone === settings.timezone;
      const records = dashboard
        ? await report(date, date, settings)
        : recentOnly
          ? [
              ...historyRows.filter((r) => r.date !== date),
              ...(await report(date, date, settings)),
            ]
          : format(await pages("/attendance?history=true"), settings);
      if (seq !== revision) return;
      if (!dashboard) {
        historyRows = records;
        historyDay = date;
        historyZone = settings.timezone;
      }
      refreshPage({
        students,
        records,
        settings,
        canEditTimes: member.role === "admin",
        plannedAbsences: plans,
        alerts,
        admin: {
          name: settings.contactName || member.displayName,
          email: settings.contactEmail || "",
        },
      });
      lastSyncKey = who.syncKey;
      lastFullSync = performance.now();
      ready = true;
      blocked = false;
      lock(false);
      message("Synced · " + new Date().toLocaleTimeString());
    } catch (e) {
      if (seq === revision) {
        blocked = true;
        lock(true);
        fail(e);
        document
          .querySelectorAll(".modal-bg.open")
          .forEach((node) => node.classList.remove("open"));
      }
    }
  }
  async function write(work) {
    if (!ready || blocked || busy)
      throw Error("Wait for synchronization before saving.");
    busy = true;
    revision++;
    lock(true);
    selector.disabled = button.disabled = true;
    message("Saving…");
    try {
      return await work();
    } catch (e) {
      fail(e);
      throw e;
    } finally {
      busy = false;
      selector.disabled = button.disabled = false;
      await refresh();
    }
  }
  function markEvent(studentId, action) {
    const payload = { studentId, action, idempotencyKey: crypto.randomUUID() };
    const send = () => request("/attendance/events", "POST", payload);
    return write(async () => {
      try {
        return await send();
      } catch (e) {
        if (e.retry) return send();
        throw e;
      }
    });
  }
  function start(fn) {
    refreshPage = fn;
    button.onclick = refresh;
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("offline", () => {
      revision++;
      blocked = true;
      lock(true);
      message("Offline · reconnect before saving", true);
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refresh();
    });
    setInterval(() => {
      if (!document.hidden && !selector.matches(":focus")) refresh(true);
    }, 15000);
    refresh();
  }
  return {
    start,
    refresh,
    markEvent,
    report,
    fail,
    lastEvent: (r) => r?.events?.at(-1),
    identify: (descriptor) => request("/face-matches", "POST", { descriptor }),
    template: (id, data) =>
      write(() =>
        request(
          "/students/" + id + "/face-template",
          data ? "POST" : "DELETE",
          data,
        ),
      ),
    previewMigration: (body) => request("/migrations/preview", "POST", body),
    commitMigration: (body) =>
      write(() => request("/migrations", "POST", body)),
    invite: (email) =>
      write(() => request("/members/invite", "POST", { email })),
    devices: () => request("/kiosks"),
    register: (label) => write(() => request("/kiosks", "POST", { label })),
    revoke: (id) => write(() => request("/kiosks/" + id, "DELETE")),
    saveStudent: (id, details) =>
      write(() =>
        request(
          id ? "/students/" + id : "/students",
          id ? "PATCH" : "POST",
          details,
        ),
      ),
    correctTimes: (id,changes) => write(() => request("/attendance/"+id+"/times","PATCH",{changes})),
    saveSettings: (s) => write(() => request("/settings", "PATCH", s)),
    addPlannedAbsence: (item) =>
      write(() => request("/planned-absences", "POST", item)),
    removePlannedAbsence: (id) =>
      write(() => request("/planned-absences/" + id, "DELETE")),
    csv: (v) =>
      '"' +
      String(v ?? "")
        .replace(/^(?=\s*[=+@-])/, "'")
        .replaceAll('"', '""') +
      '"',
  };
})();
