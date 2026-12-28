# Phase 10 · Production handoff

**Hold customer traffic.** The production candidate uses the existing Amplify Gen 3 app and a separate Neon Free project. The live main branch still hosts the earlier browser-based release. The preview environment is for synthetic testing.

## Environment boundaries

| Environment | Branch | Login origin | STAFF_MODE |
|---|---|---|---|
| Preview | phase-9d-preview | https://preview-4qpw--tuition-attendance-demo.amplify.app | totp |
| Production | main | https://tuition-attendance-demo.amplify.app | totp-production |

Production requires the exact origin binding in tuition.deployment. Each environment has independent database credentials, MFA encryption, biometric encryption, import verification, backup reader and archive keys. Never copy preview credentials to production. Do not rerun initial provisioning on a configured database. The package has passed a loopback startup check against the isolated production database. This check does not validate public cookies, TLS termination, webcam hardware or customer workflows.

## Before promoting

1. Confirm the customer's identity, institute name, administrator name, verified mailbox, expected daily operating hours, student count and kiosks. Confirm appropriate data location and retention for this institute. Hosting is in Stockholm and the database in Frankfurt.
2. Verify a fresh encrypted production archive, a separate off-device copy and independent key escrow. Test retrieval from the off-device copy. Reconcile withdrawals, deletions, disabled staff and kiosk revocations before restoring access. Never re-enable stale credentials on restore.
3. Validate the actual usage model, log costs and outage policy. [Amplify Basic](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html) limits compute, memory and delivery across apps. CloudWatch Logs is separately billed beyond the shared allowance. [Neon Free](https://neon.com/pricing) is quota-limited. Application polling, face matching, scheduled dumps and data exports all contribute to usage. The earlier Amplify database BCU estimate is not a Neon estimate. The free plans cannot promise uninterrupted availability, 35-day point-in-time recovery or an account-wide zero bill.
4. Rehearse customer device workflows with synthetic data, including manual attendance, camera opt-in and withdrawal, administrator and teacher access, reports, kiosk revocation, mobile sync and recovery. Back up each browser's existing IndexedDB data on its original origin. Never switch while staff still need the old site without a migration window.
5. From backend, use the production private folder with node production-check.mjs. For enrollment use CLASSROOM_ENV=production and node enroll-staff.mjs with the folder, admin action, verified email, institute name and display name, passing the owner connection by protected standard input. Deliver the activation code and authenticator setup key separately. Activation expires after 24 hours. Do not issue before cutover is scheduled.
6. Only after approval of the cutover and cost conditions, publish the production runtime settings using configure-preview.mjs publish with the production private folder and explicit production argument. Review the main branch deployment and GitHub Pages workflow before merging. Record the prior release ID. Verify the deployed login, MFA, institute selection, logout and isolation before releasing the link. No customer should receive a preview URL or a deployment-specific URL.
7. If sign-in fails, stop writes and restore the prior application deployment. A code rollback cannot undo attendance or migration writes. Preserve both data sources, reconcile cloud changes and prohibit simultaneous entry in two systems.

## Production archive operations

The Mac job com.classroom.neon-production-backup is separate from the preview job. It checks at login and 07:15, 13:15 and 19:15 local time. The scheduler reuses the latest verified snapshot each UTC day. Use --fresh for an additional manual snapshot. It needs Docker Desktop, the operator's logged-in Mac and connectivity. The keys/daily directory has backup.log and error.log. Check archive freshness daily and before cutover. No automated deletion is configured.

From the repository root on the operator Mac, test the latest archive offline.

```sh
base="$HOME/Library/Application Support/ClassroomProduction"
archive=$(find "$base/archives" -name '*.tbackup' | sort | tail -1)
node backend/restore-check.mjs "$base/keys/archive.backup-key" "$archive"
```

Local archives and keys on one machine share the same loss risk. The daily job is not a substitute for off-device protection.

The production job copies authenticated .tbackup files to the private Google Drive desktop folder and checks the copied bytes. Check the online listing separately and monitor free space. A local copy alone cannot confirm sync. Keep archive.backup-key and production.json in a separate secure recovery vault outside Drive and Git. Test recovery on another device before accepting real records.

## Administrator setup

Use the matching private key directory and supply the matching Neon owner connection through protected stdin. Run from backend after building. Set CLASSROOM_ENV=production only for production.

- Run `node enroll-staff.mjs "$keys" invite` and deliver the private setup file securely. The administrator opens /login#setup and enters their details. A ticket allows one submission and expires after seven days.
- Verify the institute, authority and mailbox independently. Run `node enroll-staff.mjs "$keys" approve "$verifiedEmail" "$requestId"` before expiry. Deliver activation and authenticator information separately. Require MFA and verify sign-in before migration.
- Review expired requests for removal. After disaster recovery invalidate outstanding setup tickets before reopening access.
