import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { api } from "../src/api.js";
import { frontend } from "../src/frontend.js";
import { pool } from "../src/db.js";

test("migration reads both local formats, preserves backups and excludes biometrics", async () => {
  const db = pool(),
    owner = pool(true),
    tenant = randomUUID(),
    user = randomUUID();
  const app = api(db, {
    async access(t) {
      if (t !== user) throw Error();
      return user;
    },
    async email() {
      throw Error();
    },
  });
  frontend(app, "../dist");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await owner.query(
      "INSERT INTO tuition.institutes(id,name) VALUES($1,'Example Institute')",
      [tenant],
    );
    await owner.query(
      "INSERT INTO tuition.users VALUES($1,$1::uuid::text,'Sample Admin')",
      [user],
    );
    await owner.query(
      "INSERT INTO tuition.memberships VALUES($1,$2,'admin',true)",
      [tenant, user],
    );
    const origin = await app.listen({ host: "127.0.0.1", port: 0 });
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const uploads: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST") uploads.push(r.postData() || "");
    });
    await page.addInitScript(
      (value) => sessionStorage.setItem("classroom.access", value),
      user,
    );
    await page.goto(origin + "/migration.html");
    await page.click("#discover");
    await page.getByText("No browser records found here.").waitFor();
    assert.equal((await page.evaluate(() => indexedDB.databases())).length, 0);
    const sample = {
      students: [
        {
          id: "s",
          name: "Test learner",
          cls: "Grade 3",
          faceConsent: true,
          faceImage: "sensitive-test",
          faceDescriptor: [123],
        },
      ],
      records: [
        {
          studentId: "s",
          status: "Present",
          date: "2025-10-20",
          time: "9:30 AM",
        },
      ],
    };
    await page.evaluate(
      (state) =>
        new Promise<void>((resolve) => {
          localStorage.setItem(
            "classroom-attendance-pages-demo-v1",
            JSON.stringify(state),
          );
          const req = indexedDB.open("classroom-attendance-persistent-v2", 1);
          req.onupgradeneeded = () => req.result.createObjectStore("items");
          req.onsuccess = () => {
            const tx = req.result.transaction("items", "readwrite");
            tx.objectStore("items").put(state, "state");
            tx.oncomplete = () => {
              req.result.close();
              resolve();
            };
          };
        }),
      sample,
    );
    await page.click("#discover");
    for (const source of ["Use IndexedDB", "Use Legacy localStorage", "file"]) {
      if (source === "file")
        await page.setInputFiles("#file", {
          name: "original.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(sample)),
        });
      else await page.getByText(source, { exact: true }).click();
      await page
        .locator("#summary", { hasText: "1 face enrollments excluded" })
        .waitFor();
      assert.equal(await page.isDisabled("#preview"), true);
      const download = page.waitForEvent("download");
      await page.click("#download");
      assert.deepEqual(
        JSON.parse(await readFile(await (await download).path(), "utf8")),
        sample,
      );
      await page.check("#saved");
      await page.click("#preview");
      if (source === "Use IndexedDB") {
        await page.check("#approved");
        assert.equal(
          (
            await owner.query(
              "SELECT 1 FROM tuition.students WHERE institute_id=$1",
              [tenant],
            )
          ).rowCount,
          0,
        );
        await page.click("#commit");
        await page
          .locator("#notice", { hasText: "Import completed" })
          .waitFor();
      } else
        await page
          .locator("#notice", { hasText: "Already imported" })
          .waitFor();
      const report = page.waitForEvent("download");
      await page.click("#report");
      const json = JSON.parse(
        await readFile(await (await report).path(), "utf8"),
      );
      assert.equal(json.report.inserted.events, 1);
    }
    await page.getByText("Use Legacy localStorage", { exact: true }).click();
    const fresh = await page.evaluate(() => {
      const key = "classroom-attendance-pages-demo-v1";
      const original = localStorage.getItem(key)!;
      localStorage.setItem(
        key,
        JSON.stringify({
          students: [{ id: "new", name: "Test Two", cls: "Class" }],
          records: [],
        }),
      );
      return original;
    });
    await page.getByText("Use Legacy localStorage", { exact: true }).click();
    await page.click("#download");
    await page.check("#saved");
    await page.click("#preview");
    await page.check("#approved");
    await page.evaluate(
      (s) => localStorage.setItem("classroom-attendance-pages-demo-v1", s),
      fresh,
    );
    await page.click("#commit");
    await page.locator("#notice", { hasText: "Source changed" }).waitFor();
    assert.equal(uploads.length, 5);
    for (const body of uploads)
      assert.doesNotMatch(
        body,
        /faceConsent|faceImage|faceDescriptor|sensitive-test/,
      );
    assert.equal(
      await page.evaluate(() =>
        localStorage.getItem("classroom-attendance-pages-demo-v1"),
      ),
      JSON.stringify(sample),
    );
    assert.equal(
      (
        await owner.query(
          "SELECT 1 FROM tuition.attendance_events WHERE institute_id=$1",
          [tenant],
        )
      ).rowCount,
      1,
    );
  } finally {
    await browser.close();
    await app.close();
    try {
      for (const table of [
        "migration_items",
        "migration_batches",
        "audit_logs",
        "planned_absences",
        "attendance_events",
        "attendance_records",
        "students",
        "institute_settings",
        "memberships",
      ])
        await owner.query(
          "DELETE FROM tuition." + table + " WHERE institute_id=$1",
          [tenant],
        );
      await owner.query("DELETE FROM tuition.users WHERE id=$1", [user]);
      await owner.query("DELETE FROM tuition.institutes WHERE id=$1", [tenant]);
    } finally {
      await db.end();
      await owner.end();
    }
  }
});
