(() => {
  const el = (id) => document.getElementById(id);
  let raw,
    backup,
    links = [],
    approval,
    receipt,
    readSource,
    member;
  function notice(message, error = false) {
    el("notice").textContent = message;
    el("notice").className = error ? "error" : "";
  }
  function download(text, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([text], { type: "application/json" }),
    );
    a.download = name + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  function invalidate() {
    approval = null;
    el("approved").checked = false;
    el("commit").disabled = true;
    el("confirmBox").hidden = true;
    el("report").hidden = true;
  }
  function reset() {
    invalidate();
    links = [];
    raw = backup = readSource = null;
    el("plan").hidden = el("backup").hidden = true;
    el("saved").checked = el("settings").checked = false;
    el("saved").disabled = el("preview").disabled = true;
    el("choices").replaceChildren();
    el("faces").replaceChildren();
    notice("");
  }
  function task(fn) {
    return async () => {
      const panels = document.querySelectorAll("section");
      panels.forEach((e) => (e.inert = true));
      try {
        await fn();
      } catch (e) {
        invalidate();
        notice(e.message, true);
      } finally {
        panels.forEach((e) => (e.inert = false));
      }
    };
  }
  async function readIndexed() {
    const name = "classroom-attendance-persistent-v2";
    if (
      indexedDB.databases &&
      !(await indexedDB.databases()).some((d) => d.name === name)
    )
      return null;
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(name);
      // Older engines may not support databases(). Abort creation on a missing store.
      req.onupgradeneeded = () => req.transaction.abort();
      req.onerror = () =>
        req.error?.name === "AbortError" ? resolve(null) : reject(req.error);
      req.onblocked = () =>
        reject(Error("Close other Classroom tabs and retry."));
      req.onsuccess = () => {
        const db = req.result;
        try {
          if (!db.objectStoreNames.contains("items"))
            throw Error("Unexpected browser database layout.");
          const get = db
            .transaction("items", "readonly")
            .objectStore("items")
            .get("state");
          get.onsuccess = () =>
            resolve(
              get.result === undefined ? null : JSON.stringify(get.result),
            );
          get.onerror = () => reject(get.error);
        } catch (e) {
          reject(e);
        } finally {
          db.close();
        }
      };
    });
  }
  const readOld = () =>
    localStorage.getItem("classroom-attendance-pages-demo-v1");
  el("discover").onclick = task(async () => {
    reset();
    el("file").value = "";
    el("sources").replaceChildren();
    const messages = [];
    for (const [name, read] of [
      ["IndexedDB", readIndexed],
      ["Legacy localStorage", readOld],
    ]) {
      try {
        if ((await read()) == null) continue;
        const b = document.createElement("button");
        b.textContent = "Use " + name;
        b.onclick = task(() => select(read, name));
        el("sources").append(b);
      } catch {
        messages.push(name + " unavailable.");
      }
    }
    el("found").textContent =
      messages.join(" ") ||
      (el("sources").children.length
        ? "Choose one snapshot below."
        : "No browser records found here.");
  });
  el("file").onchange = task(async () => {
    const file = el("file").files[0];
    if (!file) return;
    await select(() => file.text(), file.name);
  });
  function pick(obj, keys) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj))
      throw Error("Invalid backup entry. Check the original JSON.");
    const out = {};
    for (const k of keys.split(" ")) {
      if (!Object.hasOwn(obj, k)) continue;
      const v = obj[k];
      if (
        k === "classDays"
          ? !Array.isArray(v) || !v.every(Number.isInteger)
          : v !== null && typeof v === "object"
      )
        throw Error("Invalid backup field " + k);
      out[k] = v;
    }
    return out;
  }
  async function select(read, name) {
    reset();
    const text = await read();
    if (!text) throw Error("Source no longer available.");
    let state;
    try {
      state = JSON.parse(text);
    } catch {
      throw Error("Invalid JSON. Choose an original backup.");
    }
    if (!Array.isArray(state?.students) || !Array.isArray(state.records))
      throw Error("Missing students or attendance records.");
    const sensitive = state.students.filter(
      (s) => s.faceConsent || s.faceImage || s.faceDescriptor,
    );
    for (const s of sensitive) {
      const item = document.createElement("li");
      item.textContent = s.name + " · " + s.cls;
      el("faces").append(item);
    }
    el("review").hidden = !sensitive.length;
    // Explicit allowlist. Do not forward photos, descriptors or unexpected nested objects.
    backup = {
      students: state.students.map((s) =>
        pick(
          s,
          "id name cls rollNumber guardianName guardianPhone active createdAt",
        ),
      ),
      records: state.records.map((r) => ({
        ...pick(
          r,
          "id studentId date cls status time checkedOutTime checkedInAt checkedOutAt by checkedOutBy",
        ),
        ...(r.events !== undefined
          ? { events: r.events.map((e) => pick(e, "type at time method by")) }
          : {}),
      })),
      plannedAbsences: (state.plannedAbsences ?? []).map((p) =>
        pick(p, "id studentId startDate endDate note createdAt"),
      ),
      settings: pick(
        state.settings ?? {},
        "checkoutRequired absenceThreshold classDays",
      ),
      admin: pick(state.admin ?? {}, "name email"),
    };
    raw = text;
    readSource = read;
    el("summary").textContent =
      name +
      " · " +
      backup.students.length +
      " students · " +
      backup.records.length +
      " daily records · " +
      backup.plannedAbsences.length +
      " planned absences · " +
      sensitive.length +
      " face enrollments excluded";
    el("changes").textContent =
      "Source settings " +
      JSON.stringify({ ...backup.settings, ...backup.admin });
    el("backup").hidden = false;
  }
  el("download").onclick = () => {
    download(raw, "classroom-original-" + Date.now());
    el("saved").disabled = false;
  };
  el("saved").onchange = () => {
    invalidate();
    el("preview").disabled = !el("saved").checked;
    el("plan").hidden = true;
  };
  el("settings").onchange = () => {
    invalidate();
    el("plan").hidden = true;
  };
  el("approved").onchange = () =>
    (el("commit").disabled = !el("approved").checked || !approval);
  function show(data) {
    invalidate();
    el("plan").hidden = false;
    const r = data.report;
    const table = document.createElement("table");
    table.innerHTML =
      "<thead><tr><th>Records</th><th>Source</th><th>New</th></tr></thead>";
    for (const [key, title] of Object.entries({
      students: "Students",
      records: "Attendance days",
      events: "Check-in/out events",
      plannedAbsences: "Planned absences",
    })) {
      const row = table.insertRow();
      for (const value of [title, r.source[key], r.inserted[key]])
        row.insertCell().textContent = value;
    }
    el("result").replaceChildren(
      table,
      document.createTextNode(
        "Previously mapped rows: " +
          r.reused +
          " · Linked students: " +
          r.linked +
          "\n" +
          r.inferredTimes +
          " display times interpreted in " +
          r.timezone +
          ". Settings import: " +
          (r.settingsApplied ? "yes" : "no") +
          ".",
      ),
    );
    el("choices").replaceChildren();
    el("issues").textContent = "";
    if (data.id) {
      receipt = {
        institute: member.name,
        instituteId: member.instituteId,
        ...data,
      };
      el("report").hidden = false;
      notice(
        (data.alreadyImported
          ? "Already imported. No new writes. Original report shown."
          : "Import completed.") +
          " Batch " +
          data.id,
      );
      return;
    }
    el("issues").textContent = data.conflictCount
      ? data.conflictCount +
        " conflicts. Correct a working copy and preview again. No changes saved.\n" +
        data.conflicts.join("\n")
      : "";
    for (const choice of data.choices) {
      const label = document.createElement("label");
      label.textContent =
        choice.name +
        " · " +
        choice.source +
        " — link only if this is the same student. Existing profile details will be kept. ";
      const select = document.createElement("select");
      select.add(new Option("Review possible duplicate", ""));
      for (const option of choice.options)
        select.add(new Option(option.label, option.id));
      select.onchange = () => {
        links = links.filter((l) => l.source !== choice.source);
        if (select.value)
          links.push({ source: choice.source, target: select.value });
        invalidate();
      };
      label.append(select);
      el("choices").append(label);
    }
    approval = data.confirmation;
    el("confirmBox").hidden = !approval;
    notice(
      approval
        ? "Review totals for " + member.name + " before confirming."
        : "Resolve conflicts and preview again. No changes saved.",
    );
  }
  function payload() {
    return { backup, applySettings: el("settings").checked, links };
  }
  async function verify() {
    if (!el("saved").checked || raw !== (await readSource()))
      throw Error(
        "Source changed or backup not confirmed. Select the source and back it up again.",
      );
  }
  el("preview").onclick = task(async () => {
    invalidate();
    await verify();
    const body = payload();
    if (
      new Blob([JSON.stringify(body)]).size >
      (globalThis.CLASSROOM_API ? 2 : 16) * 1024 * 1024
    )
      throw Error(
        "Sanitized backup exceeds this environment’s upload limit. No data sent.",
      );
    notice("Checking records…");
    show(await AttendanceStore.previewMigration(body));
  });
  el("commit").onclick = task(async () => {
    if (!approval || !el("approved").checked) return;
    await verify();
    notice("Importing…");
    const data = await AttendanceStore.commitMigration({
      ...payload(),
      confirmation: approval,
      backupConfirmed: true,
    });
    show(data);
  });
  el("report").onclick = () =>
    download(
      JSON.stringify(receipt, null, 2),
      "classroom-report-" + receipt.id,
    );
  AttendanceStore.start((m) => {
    member = m;
    el("destination").textContent = m.name + " · " + m.instituteId;
  });
})();
