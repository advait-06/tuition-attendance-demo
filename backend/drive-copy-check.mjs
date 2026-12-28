import { replicate } from "./drive-copy.mjs";
import { randomUUID, randomBytes, createCipheriv } from "node:crypto";
import {
  realpathSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const base = realpathSync(mkdtempSync(join(tmpdir(), "drive-copy-"))),
  local = join(base, "local"),
  dest = join(base, "drive");
try {
  mkdirSync(local);
  mkdirSync(dest);
  const key = randomBytes(32);
  function sample(day) {
    const path = join(
      local,
      "tuition-2026-12-" + day + "T11-02-33.567Z-" + randomUUID() + ".tbackup",
    );
    const magic = Buffer.from("TUITION1"),
      iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(magic);
    writeFileSync(
      path,
      Buffer.concat([
        magic,
        iv,
        cipher.update("synthetic"),
        cipher.final(),
        cipher.getAuthTag(),
      ]),
    );
    return path;
  }
  const current = sample(27);
  sample(26);
  for (const name of [
    "reader.json",
    "archive.backup-key",
    "other.tbackup",
    "password.txt",
    "unfinished.partial",
  ])
    writeFileSync(join(local, name), "excluded");
  assert.throws(() => replicate(local, dest, current, randomBytes(32)));
  assert.equal(readdirSync(dest).length, 0);
  assert.equal(replicate(local, dest, current, key), 2);
  assert.equal(replicate(local, dest, current, key), 0);
  assert.equal(readdirSync(dest).length, 2);
  const target = current.replace(local, dest);
  writeFileSync(target, "conflict");
  assert.throws(() => replicate(local, dest, current, key));
  assert.equal(readFileSync(target, "utf8"), "conflict");
  console.log(
    "Verified encrypted-only copy, missed-day catchup, deduplication and conflict protection",
  );
} finally {
  rmSync(base, { recursive: true, force: true });
}
