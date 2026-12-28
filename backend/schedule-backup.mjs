// Generate a macOS user LaunchAgent. Only the reviewed backup scripts are copied.
import {
  mkdirSync,
  writeFileSync,
  realpathSync,
  copyFileSync,
  chmodSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
const [folder, dest, drive] = process.argv.slice(2).map((p) => realpathSync(p));
const job = join(folder, "daily");
mkdirSync(job, { mode: 0o700, recursive: true });
for (const file of ["backup.mjs", "daily-backup.mjs", "drive-copy.mjs"]) {
  const target = join(job, file);
  copyFileSync(fileURLToPath(new URL(file, import.meta.url)), target);
  chmodSync(target, 0o600);
}
const label =
  process.env.CLASSROOM_ENV === "production"
    ? "com.classroom.neon-production-backup"
    : "com.classroom.neon-preview-backup";
const esc = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const args = [process.execPath, join(job, "daily-backup.mjs"), folder, dest];
if (drive) args.push(drive);
const plist = join(job, label + ".plist");
writeFileSync(
  plist,
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array>${args.map((a) => "<string>" + esc(a) + "</string>").join("")}</array>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string></dict>
<key>RunAtLoad</key><true/>
<key>StartCalendarInterval</key><array>${[7, 13, 19].map((h) => "<dict><key>Hour</key><integer>" + h + "</integer><key>Minute</key><integer>15</integer></dict>").join("")}</array>
<key>StandardOutPath</key><string>${esc(join(job, "backup.log"))}</string>
<key>StandardErrorPath</key><string>${esc(join(job, "error.log"))}</string>
</dict></plist>`,
  { mode: 0o600 },
);
execFileSync("/usr/bin/plutil", ["-lint", plist], { stdio: "inherit" });
