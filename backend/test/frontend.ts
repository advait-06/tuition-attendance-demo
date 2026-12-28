import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { randomUUID, randomBytes } from "node:crypto";
import { api } from "../src/api.js";
import { pool } from "../src/db.js";
import { frontend } from "../src/frontend.js";

test("two isolated browsers synchronize via PostgreSQL and keep browser data", async () => {
  process.env.FACE_KEY = randomBytes(32).toString("hex");
  const db = pool(),
    owner = pool(true);
  const [tenant, x, y] = [randomUUID(), randomUUID(), randomUUID()];
  const app = api(db, {
    async access(t) {
      if (t !== x && t !== y) throw Error();
      return t;
    },
    async email() {
      throw Error();
    },
  });
  frontend(app, "../dist");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await owner.query(
      "INSERT INTO tuition.institutes(id,name) VALUES ($1,'Example school')",
      [tenant],
    );
    await owner.query(
      "INSERT INTO tuition.users VALUES ($1,$1::uuid::text,'Admin'),($2,$2::uuid::text,'Teacher')",
      [x, y],
    );
    await owner.query(
      "INSERT INTO tuition.memberships VALUES($1,$2,'admin',true),($1,$3,'teacher',true)",
      [tenant, x, y],
    );
    const origin = await app.listen({ host: "127.0.0.1", port: 0 });
    async function open(user: string, path: string) {
      const page = await browser.newPage();
      page.setDefaultTimeout(7500);
      page.on("pageerror", (e) => console.error(e.message));
      await page.addInitScript(
        (value) => sessionStorage.setItem("classroom.access", value),
        user,
      );
      await page.goto(origin + path);
      await page.locator("[role=status]", { hasText: "Synced" }).waitFor();
      return page;
    }
    const a = await open(x, "/"),
      b = await open(y, "/admin.html");
    assert.equal(await b.isVisible("#saveSettings"), false);
    await a.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const req = indexedDB.open("classroom-attendance-persistent-v2", 1);
          req.onupgradeneeded = () => req.result.createObjectStore("items");
          req.onsuccess = () => {
            const tx = req.result.transaction("items", "readwrite");
            tx.objectStore("items").put({ students: ["original"] }, "state");
            tx.oncomplete = () => {
              req.result.close();
              resolve();
            };
          };
        }),
    );
    await a.click(".heading button");
    await a.fill("#newName", "Synthetic Learner");
    await a.fill("#newClass", "Pilot");
    await a.click("#saveStudentButton");
    await a.locator("#rosterList", { hasText: "Synthetic Learner" }).waitFor();
    await a.getByText("Done", { exact: true }).click();
    await b.evaluate(() => window.dispatchEvent(new Event("focus")));
    await b.click("[data-student]");
    await b.locator("[data-action=checkOut]").waitFor();
    await a.reload();
    await a.locator("#recordButton", { hasText: "Check out" }).waitFor();
    await a.click("#recordButton");
    await a.locator("#recordButton", { hasText: "Check in" }).waitFor();
    await b.click("#refresh");
    await b.locator("#daily", { hasText: "Checked out" }).waitFor();
    const download = b.waitForEvent("download");
    await b.click("[data-report=daily]");
    const csv = await (
      await import("node:fs/promises")
    ).readFile(await (await download).path(), "utf8");
    assert.match(csv, /checkIn.*Teacher/);
    assert.match(csv, /checkOut.*Admin/);
    await b.fill("#planNote", "Planned trip");
    await b.click("#addPlan");
    await b.locator("#plans", { hasText: "Planned trip" }).waitFor();
    await a.goto(origin + "/admin.html");
    await a.locator("#plans", { hasText: "Planned trip" }).waitFor();
    await a.click("[data-remove]");
    await a.locator("[data-remove]").waitFor({ state: "detached" });
    assert.equal(await b.locator("[data-edit-time]").count(), 0);
    await a.click("[data-edit-time]");
    const edits = a.locator("#timeFields input");
    assert.equal(await edits.count(), 2);
    await edits.first().fill("00:00");
    await a.click("#saveTimes");
    await a.locator("#timeEditor").waitFor({ state: "hidden" });
    await a.fill("#lateAfter", "08:30");
    await a.fill("#scheduledExit", "17:30");
    await a.check("#faceEnabled");
    await a.selectOption("#checkoutRule", "required");
    await a.click("#saveSettings");
    await a.locator("#message", { hasText: "Settings saved" }).waitFor();
    await a.reload();
    await a.locator("[role=status]", { hasText: "Synced" }).waitFor();
    assert.equal(await a.inputValue("#lateAfter"), "08:30");
    assert.equal(await a.inputValue("#scheduledExit"), "17:30");
    await a.click("[data-edit-time]");
    assert.equal(await edits.first().inputValue(), "00:00");
    await a.keyboard.press("Escape");
    assert.equal(await a.inputValue("#checkoutRule"), "required");
    await a.context().setOffline(true);
    await a.locator("[role=status]", { hasText: "Offline" }).waitFor();
    await a.context().setOffline(false);
    await a.locator("[role=status]", { hasText: "Synced" }).waitFor();
    assert.deepEqual(
      await a.evaluate(
        () =>
          new Promise((resolve) => {
            const req = indexedDB.open("classroom-attendance-persistent-v2");
            req.onsuccess = () => {
              const read = req.result
                .transaction("items")
                .objectStore("items")
                .get("state");
              read.onsuccess = () => resolve(read.result);
            };
          }),
      ),
      { students: ["original"] },
    );
    await b.goto(origin + "/index.html");
    await b.locator("[role=status]", { hasText: "Synced" }).waitFor();
    assert.equal(await b.isVisible(".heading button"), false);
    assert.ok(await a.isChecked("#faceEnabled"));
    await a.fill("#deviceLabel", "Front desk");
    await a.click("#registerDevice");
    await a.locator("#pairCode", { hasText: /[a-zA-Z0-9_-]{43}/ }).waitFor();
    const code = await a.innerText("#pairCode");
    await a.goto(origin + "/index.html");
    await a.locator("[role=status]", { hasText: "Synced" }).waitFor();
    await a.evaluate("FaceCapture.load()");
    await a.evaluate(
      "FaceCapture.photo=async()=>Array.from({length:128},(_,i)=>i===1?1:0)",
    );
    await a.click(".heading button");
    await a.getByText("Edit", { exact: true }).click();
    await a.fill("#reference", "Synthetic consent");
    await a.check("#consent");
    await a.click("#enroll");
    await a.locator("#faceMessage", { hasText: "Face enrolled" }).waitFor();
    const kiosk = await browser.newPage();
    kiosk.setDefaultTimeout(8000);
    await kiosk.goto(origin + "/kiosk.html");
    await kiosk.fill("#code", code);
    await kiosk.click("#pair");
    await kiosk.locator("#start").waitFor();
    await kiosk.evaluate(
      "FaceCapture.start=async()=>{};FaceCapture.descriptors=async()=>[Array.from({length:128},(_,i)=>i===1?1:0)]",
    );
    await owner.query(
      "UPDATE tuition.attendance_events SET occurred_at=occurred_at-interval '45 seconds' WHERE institute_id=$1",
      [tenant],
    );
    await kiosk.click("#start");
    await kiosk.locator("#detail", { hasText: "Checked in" }).waitFor();
    assert.equal(await kiosk.innerText("#student"), "Synthetic Learner");
    await a.getByText("Done", { exact: true }).click();
    await a.goto(origin + "/admin.html");
    await a.locator("[role=status]", { hasText: "Synced" }).waitFor();
    await a.click("#listDevices");
    await a.getByText("Revoke", { exact: true }).click();
    await kiosk.locator("#pairForm").waitFor({ timeout: 12000 });
    assert.equal(
      await kiosk.evaluate(() => sessionStorage.getItem("classroom.kiosk")),
      null,
    );
    await kiosk.close();
    await a.goto(origin + "/index.html");
    await a.locator("[role=status]", { hasText: "Synced" }).waitFor();
    await a.click(".heading button");
    await a.getByText("Edit", { exact: true }).click();
    a.once("dialog", (d) => d.accept());
    await a.click("#withdraw");
    await a.locator("#faceMessage", { hasText: "Template removed" }).waitFor();
    await b.goto(origin + "/kiosk.html");
    await b.locator("#student").waitFor();
  } finally {
    await browser.close();
    await app.close();
    try {
      for (const table of [
        "face_templates",
        "audit_logs",
        "planned_absences",
        "attendance_events",
        "attendance_records",
        "kiosk_devices",
        "students",
        "institute_settings",
        "memberships",
      ])
        await owner.query(
          "DELETE FROM tuition." + table + " WHERE institute_id=$1",
          [tenant],
        );
      await owner.query("DELETE FROM tuition.users WHERE id IN ($1,$2)", [
        x,
        y,
      ]);
      await owner.query("DELETE FROM tuition.institutes WHERE id=$1", [tenant]);
    } finally {
      await Promise.all([db.end(), owner.end()]);
    }
  }
});
