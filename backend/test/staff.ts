import {
  staffOrigin,
  previewOrigin,
  productionOrigin,
} from "../src/deployment.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";

import { api } from "../src/api.js";
import { pool } from "../src/db.js";
import { staff, enrollment } from "../src/staff.js";
test("staff activation, password login, session binding, revocation and throttling", async () => {
  const owner = pool(true),
    db = pool(),
    subject = randomUUID(),
    key = randomBytes(32),
    origin = "https://example.test";
  const server = api(db, staff(db, key, origin));
  const { sealed, base32, activation, activationHash } = enrollment(
    subject,
    key,
  );

  const email = subject + "@example.test",
    password = randomBytes(24).toString("hex");
  const post = (payload: Record<string, string>) =>
    server.inject({
      method: "POST",
      url: "/api/staff/login",
      headers: { origin },
      payload,
    });
  try {
    await owner.query(
      "INSERT INTO tuition.staff_auth(subject,email,enrolled_secret,activation,activate_until) VALUES($1,$2,$3,$4,now()+interval '1 day')",
      [subject, email, sealed, activationHash],
    );
    const page = await server.inject("/login");
    assert.match(page.body, /<script src="\/auth\.js"><\/script>/);
    assert.match((await server.inject("/auth.js")).body, /\/api\/staff\/login/);

    assert.equal(
      (await post({ email, password, activation: "wrong" })).statusCode,
      401,
    );
    assert.equal((await post({ email, password })).statusCode, 401);
    const response = await post({ email, password, activation });
    assert.equal(response.statusCode, 200);
    const cookie = String(response.headers["set-cookie"]).split(";")[0];
    assert.match(
      String(response.headers["set-cookie"]),
      /Secure; HttpOnly; SameSite=Strict/,
    );
    const authorization = "Bearer " + response.json().client;
    const me = () =>
      server.inject({
        url: "/api/v1/me/institutes",
        headers: { authorization, cookie },
      });
    assert.equal((await me()).statusCode, 200);
    assert.equal(
      (
        await server.inject({
          url: "/api/v1/me/institutes",
          headers: { authorization },
        })
      ).statusCode,
      401,
    );
    assert.equal((await post({ email, password })).statusCode, 200);
    assert.equal(
      (
        await server.inject({
          method: "POST",
          url: "/api/staff/logout",
          headers: { cookie, origin },
        })
      ).statusCode,
      200,
    );
    assert.equal((await me()).statusCode, 401);
    for (let i = 0; i < 5; i++)
      assert.equal(
        (await post({ email, password: password + "wrong" })).statusCode,
        401,
      );

    assert.equal((await post({ email, password })).statusCode, 401);
    await owner.query(
      "UPDATE tuition.staff_auth SET window_start=now()-interval '16 minutes' WHERE subject=$1",
      [subject],
    );
    assert.equal((await post({ email, password })).statusCode, 200);
  } finally {
    await owner.query("DELETE FROM tuition.staff_auth WHERE subject=$1", [
      subject,
    ]);
    await server.close();
    await db.end();
    await owner.end();
  }
});

test("production and preview have separate exact origins", async () => {
  assert.equal(staffOrigin("totp"), previewOrigin);
  assert.equal(staffOrigin("totp-production"), productionOrigin);
  assert.throws(() => staffOrigin("other"));
  const db = pool();
  const app = api(db, staff(db, randomBytes(32), productionOrigin));
  try {
    const page = await app.inject("/login");
    assert.doesNotMatch(page.body, /Preview/);
    assert.doesNotMatch(page.body, /Authenticator code/);
    assert.ok(page.body.includes("/kiosk.html"));
    for (const origin of [previewOrigin, productionOrigin + ".example.test"]) {
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: "/api/staff/login",
            headers: { origin },
            payload: {},
          })
        ).statusCode,
        403,
      );
    }
  } finally {
    await app.close();
    await db.end();
  }
});
