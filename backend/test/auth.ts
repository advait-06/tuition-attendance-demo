import { generateKeyPairSync, sign, randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { verifier } from "../src/auth.js";

test("Cognito verifier with offline signed test tokens", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const auth = verifier("us-east-1_Local", "client");
  const kid = "local",
    sub = randomUUID(),
    exp = Math.floor(Date.now() / 1000) + 600;
  const { n, e } = publicKey.export({ format: "jwk" });
  auth.cacheKeys({
    keys: [{ kty: "RSA", kid, alg: "RS256", n: n!, e: e!, use: "sig" }],
  });
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  function token(data: object) {
    const input =
      encode({ alg: "RS256", kid }) +
      "." +
      encode({
        iss: "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Local",
        exp,
        sub,
        ...data,
      });
    return (
      input +
      "." +
      sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url")
    );
  }
  const access = { client_id: "client", token_use: "access" };
  const identity = {
    aud: "client",
    token_use: "id",
    email: "test@example.invalid",
    email_verified: true,
  };
  assert.equal(await auth.access(token(access)), sub);
  assert.equal(await auth.email(token(identity), sub), identity.email);
  await assert.rejects(auth.access(token(identity)));
  await assert.rejects(auth.access(token({ ...access, exp: 1 })));
  await assert.rejects(
    auth.access(token({ ...access, client_id: "different" })),
  );
  await assert.rejects(auth.email(token(identity), randomUUID()));
  await assert.rejects(
    auth.email(token({ ...identity, email_verified: false }), sub),
  );
});
