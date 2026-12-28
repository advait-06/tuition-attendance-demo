(() => {
  const el = (id) => document.getElementById(id);
  const capture = window.FaceCapture;
  let token = sessionStorage.getItem("classroom.kiosk"),
    run = 0,
    clearTimer;
  const result = (title, detail, state = "") => {
    clearTimeout(clearTimer);
    el("student").textContent = title;
    el("detail").textContent = detail;
    el("status").textContent = state;
  };
  function stop() {
    run++;
    capture.stop();
    el("hint").textContent = "Camera off";
    el("start").textContent = "Start camera";
    el("start").disabled = false;
    el("pairForm").hidden = !!token;
    el("controls").hidden = !token;
    result(
      token ? "Camera paused" : "Pair this device",
      token
        ? "Start the camera when ready."
        : "Enter the one-time code from administrator settings.",
    );
  }
  function forget() {
    token = null;
    sessionStorage.removeItem("classroom.kiosk");
    stop();
  }
  async function send(path, body) {
    const r = await fetch(
      (globalThis.CLASSROOM_API || "") + "/api/v1/kiosks/" + path,
      {
        method: body ? "POST" : "GET",
        cache: "no-store",
        headers: {
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10000),
      },
    );
    if (r.status === 401) {
      forget();
      throw Error("Pairing expired or revoked.");
    }
    if (!r.ok)
      throw Error(
        r.status === 403
          ? "Check pairing or institute settings."
          : "Attendance unconfirmed. Check with staff.",
      );
    return r.json();
  }
  el("pairForm").onsubmit = async (e) => {
    e.preventDefault();
    if (sessionStorage.getItem("classroom.access")) {
      result(
        "Sign out first",
        "Pair from a dedicated browser profile without a staff account.",
      );
      return;
    }
    el("pair").disabled = true;
    try {
      const device = await send("pair", { code: el("code").value.trim() });
      token = device.token;
      sessionStorage.setItem("classroom.kiosk", token);
      el("code").value = "";
      stop();
    } catch (e) {
      result("Pairing failed", e.message);
    } finally {
      el("pair").disabled = false;
    }
  };
  el("forget").onclick = forget;
  async function check() {
    const device = await send("me");
    if (!device.ready)
      throw Error("Ask an administrator to enable face attendance.");
  }
  el("start").onclick = async () => {
    if (el("video").srcObject) return stop();
    const ticket = ++run;
    el("start").disabled = true;
    try {
      await check();
      if (run !== ticket) return;
      result("Loading camera", "Please wait…");
      const checkedAt = Date.now();
      await capture.start();
      if (run !== ticket) return;
      el("start").disabled = false;
      el("start").textContent = "Pause camera";
      result("Ready", "Look into the camera");
      el("hint").textContent = "One person at a time";
      let armed = true,
        gone = 0,
        verified = checkedAt;
      while (run === ticket) {
        if (Date.now() - verified > 5000) {
          await check();
          verified = Date.now();
          if (ticket !== run) return;
        }
        const faces = await capture.descriptors(el("video"));
        if (ticket !== run) return;
        if (!faces.length) {
          gone ||= Date.now();
          if (Date.now() - gone > 1400) {
            armed = true;
            el("hint").textContent = "Ready for one student";
          }
        } else {
          gone = 0;
          if (faces.length > 1) el("hint").textContent = "One person at a time";
          else if (armed) {
            armed = false;
            el("hint").textContent = "Checking…";
            const scanStarted = Date.now();
            const scan = await send("scan", {
              descriptor: faces[0],
              idempotencyKey: crypto.randomUUID(),
            });
            if (ticket !== run) return;
            // A successful scan also checked the device and camera settings.
            verified = scanStarted;
            if (scan.status === "recorded")
              result(
                scan.name,
                scan.type === "checkIn" ? "Checked in" : "Checked out",
                "Attendance recorded",
              );
            else
              result(
                scan.status === "recent"
                  ? "Already recorded"
                  : "No clear match",
                "No change. Ask staff if needed.",
              );
            el("hint").textContent = "Step away before the next scan";
            clearTimer = setTimeout(
              () => result("Ready", "One person at a time"),
              4500,
            );
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 750));
      }
    } catch (e) {
      if (ticket === run) {
        stop();
        result(
          "Camera paused",
          e.message,
          "Verify attendance with staff before retrying.",
        );
      }
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
  });
  window.addEventListener("pagehide", stop);
  stop();
})();
