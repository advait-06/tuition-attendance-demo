(() => {
  const get = (id) => document.getElementById(id),
    capture = window.FaceCapture;
  const notice = (text) => (get("cameraMessage").textContent = text);
  function stop() {
    capture.stop();
    get("video").style.display = "none";
    get("camEmpty").hidden = false;
    get("cameraBtn").textContent = "Start camera";
    get("snapshotBtn").disabled = true;
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
  });
  window.addEventListener("offline", stop);
  window.faceState = () => {
    const on = settings.faceMatchingEnabled;
    get("cameraBtn").disabled = !on;
    get("faceHint").textContent = on
      ? "Use only with consent. Confirm the suggested name."
      : "An administrator can enable face matching in settings.";
    if (!on) stop();
    const student = students.find((s) => s.id === editingStudentId);
    get("facePanel").hidden =
      !student?.active || (!on && !student.faceEnrolled);
    get("enrollment").hidden = !on;
    get("withdraw").hidden = !student?.faceEnrolled;
  };
  window.resetEnrollment = () => {
    get("consent").checked = false;
    get("reference").value = "";
    get("photo").value = "";
    get("faceMessage").textContent = "";
    faceState();
  };
  get("cameraBtn").onclick = async () => {
    if (get("video").srcObject) return stop();
    get("cameraBtn").disabled = true;
    try {
      notice("Loading camera…");
      await capture.start();
      if (!settings.faceMatchingEnabled) return stop();
      get("camEmpty").hidden = true;
      get("video").style.display = "block";
      get("snapshotBtn").disabled = false;
      get("cameraBtn").textContent = "Stop camera";
      notice("One face at a time. Select Identify now.");
    } catch (e) {
      stop();
      notice(e.message);
    } finally {
      get("cameraBtn").disabled = !settings.faceMatchingEnabled;
    }
  };
  get("snapshotBtn").onclick = async () => {
    const select = get("studentSelect");
    get("snapshotBtn").disabled = true;
    select.value = "";
    updateAttendanceAction();
    try {
      const found = await capture.descriptors(get("video"));
      if (found.length !== 1)
        throw Error("Show exactly one face, or select a student manually.");
      const { studentId } = await AttendanceStore.identify(found[0]);
      if (!studentId || !students.some((s) => s.active && s.id === studentId))
        throw Error("No clear match. Select the student manually.");
      select.value = studentId;
      updateAttendanceAction();
      notice("Confirm the selected student before recording attendance.");
    } catch (e) {
      select.value = "";
      updateAttendanceAction();
      notice(e.message);
    } finally {
      get("snapshotBtn").disabled = !get("video").srcObject;
    }
  };
  async function change(withdraw) {
    const id = editingStudentId,
      output = get("faceMessage");
    if (!id) return;
    if (withdraw && !confirm("Withdraw consent and delete this face template?"))
      return;
    get("facePanel").inert = true;
    try {
      let data;
      if (!withdraw) {
        const reference = get("reference").value.trim();
        if (!get("consent").checked || !reference)
          throw Error(
            "Confirm consent and enter the consent record reference.",
          );
        output.textContent = "Checking photo…";
        const descriptor = await capture.photo(get("photo").files[0]);
        if (
          id !== editingStudentId ||
          !get("consent").checked ||
          !get("studentModal").classList.contains("open")
        )
          return;
        data = { descriptor, consent: true, reference };
      }
      await AttendanceStore.template(id, data);
      if (id === editingStudentId) {
        resetEnrollment();
        output.textContent = withdraw
          ? "Template removed."
          : "Face enrolled. Photo discarded.";
      }
    } catch (e) {
      output.textContent = e.message;
    } finally {
      get("photo").value = "";
      get("facePanel").inert = false;
    }
  }
  get("enroll").onclick = () => change(false);
  get("withdraw").onclick = () => change(true);
})();
