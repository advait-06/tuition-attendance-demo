# Phase 9F · Staff MFA and encrypted preview backups

The restricted preview uses the existing Fastify server and Neon Free. This path does not use Amplify password sign-in, Cognito, SMS or a paid email provider. The CDK / Cognito deployment path is separate. Keep main and production unchanged.

## Access

STAFF_MODE=totp requires independent 32-byte hex MFA_KEY, FACE_KEY and PREVIEW_KEY and a restricted Neon runtime. The application checks the exact preview origin and issues a secure HTTP-only same-site cookie and a tab-specific companion value only after both factors pass. The one-hour session is checked against the active staff account in PostgreSQL. Sign-out deletes the session. Each fresh sign-in requires a fresh six-digit authenticator code. Five failed attempts in a 15-minute window block the account until that window expires. Passwords use salted scrypt. TOTP seeds are AES-GCM encrypted with the account UUID as associated data. Time steps are consumed while holding the account row lock. Kiosks still require separate, revocable pairing.

Only a trusted operator may enroll staff. Verify the person's identity and mailbox independently. From backend with the compiled server and private configuration, supply the preview owner's connection by protected standard input to node enroll-staff.mjs PRIVATE_FOLDER ACTION VERIFIED_EMAIL [SCHOOL]. Never put the connection in arguments, logs, browser code or Git.

- admin creates a new institute and administrator. Use it once per new institute.
- teacher creates the verified staff identity. Use a separate dashboard invitation to grant institute access.
- suspend disables staff sign-in and removes sessions. Revoke paired kiosks separately.
- reset requires renewed identity verification. It invalidates sessions and replaces both factors. It reactivates a suspended account.

Give the authenticated recipient the authenticator setup key and the 24-hour activation code via separate secure channels. Remove the operator copies after enrollment. Use a time-based authenticator with a 30-second period, SHA-1 and six digits. On first login choose a password of 15–128 characters and enter the activation code, current authenticator code and teacher invitation if applicable. There is no public registration or password-only recovery.

## Backup and recovery

The operator's private folder holds reader.json, archive.backup-key and preview.json. Keep permissions at 0700 for directories and 0600 for files. Protect an independent recovery copy of keys separately from archives. The owner connection is not retained. Never expose the backup role to the web server.

The Mac user LaunchAgent com.classroom.neon-preview-backup checks at login and at 07:15, 13:15 and 19:15 local time. It targets one successful archive per UTC date. Docker Desktop, an active user session, network access to Neon and a cached postgres:17-alpine image are needed. Inspect daily/backup.log and daily/error.log in the private folder. Missed jobs are not equivalent to continuous backups. No automated deletion is enabled. Monitor disk space, the 128 MiB compressed archive limit, two-minute dump timeout and Neon transfer quotas. Apply the read-only backup policy to future RLS tables before relying on a new migration.

Run node daily-backup.mjs PRIVATE_FOLDER ARCHIVE_FOLDER to retry. Run node restore-check.mjs KEY_FILE ARCHIVE_FILE for a separate disposable offline restore. The check does not alter the source. Follow the Phase 9A quarantine process for any actual recovery. Reconcile old staff accounts, invitations, pairing credentials and consent before access. Invalidate old activation codes and sessions. Restore tests use non-login placeholder roles and cannot certify live provider access.

## Operating limits

[Amplify Basic](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html) caps hosting usage and CloudWatch logs may be billed separately. [Neon Free](https://neon.com/pricing) has compute, storage, network and restore limits. There is no automatic paid upgrade in this code. Free allowances do not guarantee continuous availability or a zero bill across the AWS account. The local backup folder is not off-device protection. Test a recovery from an independent copy before accepting real student data.
