# Phase 9C · Lower running costs with access checks intact

**Keep development local at ₹0 in additional AWS fees. No evaluated free plan meets the complete RDS, recovery and availability requirements.** The public Amplify site and account were untouched. The existing local machine and Docker must be available for local service. A local database alone cannot protect against loss of that machine.

## What changed

An authenticated 15-second staff poll now checks membership, role, an opaque per-institute change marker and the institute’s local date. Audited writes update the marker in the same transaction. No access decision is cached. The marker is read before fetching data so a concurrent change triggers another refresh. Missing markers fall back to regular refresh. Focus, manual refresh, reconnect, midnight and the five-minute reconciliation still fetch data. Overview polls retain the existing today-only history update. Use manual refresh for historical corrections. Future mutations must write their audit event in the same transaction.

Kiosks now use one SQL lookup for device and matching status. Every scan still checks authorization, expiry, revocation and matching settings server-side. A successful scan counts as a check from its start time. The idle interval remains approximately five seconds. No raw faces, keys or roster caches were added to the browser.

The additive migration 009_sync.sql was applied locally. Deploy database changes before the API, then the frontend. Older frontends ignore the extra field. For rollback revert the application first and leave the additive database objects intact.

## Cost model

Run `node infrastructure/amplify-basic.mjs 4 26 1` from the repository root. This models one visible staff page and one running kiosk for four hours daily, 26 days a month. The earlier six-request assumption applies to Admin records. Overview uses four. Each unchanged staff poll now takes one request, plus an ordinary refresh every five minutes. Camera status checks are estimated at 720 per hour.

| Monthly polling requests | Previous | Quiet periods after change | Reduction |
|---|---:|---:|---:|
| Overview alone | 99,840 | 28,704 | 71.3% |
| Admin records alone | 149,760 | 31,200 | 79.2% |
| Overview and kiosk | 174,720 | 103,584 | 40.7% |
| Admin records and kiosk | 224,640 | 106,080 | 52.8% |

Actual traffic includes changes, scans, writes, login, extra pages and focus events. Continuous changes can bring polling back to the original rate. Fewer requests do not proportionally reduce charges. Existing RDS and NAT hourly costs remain. The modeled Amplify backend stays awake for the same duration. Four hours a day still models 53.08–106.17 BCU-hours. Eight hours over 26 days exceeds the 100-hour allowance even at minimum capacity.

## Free options reviewed

| Option | Constraint and decision |
|---|---|
| [Amplify Basic](https://aws.amazon.com/amplify/pricing/) | No point-in-time recovery. Compute pauses at the allowance. Moving the Fastify API and identity layer would require a port. [External services are separately metered](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html). |
| [Neon Free](https://neon.com/pricing) | 100 CU-hours per project. Restore history up to six hours or 1 GB of changes. A database alone does not cover API hosting or replace 35 days of RDS recovery. |
| [Supabase Free](https://supabase.com/pricing) | 500 MB database, no included automatic backups, inactive projects can pause after a week. No equivalent recovery guarantee. |
| Local PostgreSQL and API | No new AWS services. Suitable for development and synthetic demos. Requires independent off-device recovery, reliable hosting and secure remote access before commercial use. |

No third-party database was provisioned. No student data was transferred. Changing providers would also require review of regional availability, data processing terms, restricted database roles, TLS, key custody and tenant isolation.

## Encrypted operator backup

The local tool targets the Compose development database only. Archives contain **every institute**, including encrypted templates. Never distribute them as institute exports. Use Node 24.2+ or 26, Docker Compose and a separate random 32-byte binary key with mode 0600 owned by the operator. Keep secrets outside the checkout. Escrow the backup key and the separate face encryption key independently of the archive. The database dump excludes cluster roles, service configuration and external identities.

Example for a new operator setup with existing private directories on separate volumes. Generate the key once. The exclusive create prevents replacing an existing key.

```sh
node -e 'require("node:fs").writeFileSync(process.argv[1],require("node:crypto").randomBytes(32),{flag:"wx",mode:0o600})' /private-key-volume/tuition.backup-key
node backend/backup.mjs save /private-key-volume/tuition.backup-key /protected-backups
node backend/backup.mjs verify /private-key-volume/tuition.backup-key /protected-backups/ARCHIVE.tbackup
```

For unattended operation, schedule the save command daily under the dedicated operator account using absolute paths and a PATH containing Docker. A sample crontab entry follows. No schedule was installed and no real key was generated.

```
15 2 * * * /absolute/path/to/node /absolute/path/to/backend/backup.mjs save /private-key-volume/tuition.backup-key /protected-backups
```

The operator must monitor failures and missing daily archives, confirm encrypted off-device replication and review retention. Sleeping laptops can miss scheduled runs. Keep 35 daily copies only where retention policy permits. No automatic deletion is enabled. A daily snapshot can lose a day of changes and cannot replace point-in-time recovery.

The tool uses [Node authenticated encryption](https://nodejs.org/api/crypto.html) with AES-256-GCM, a fresh random 12-byte IV and a 16-byte tag. It checks the dump process before encryption, publishes a private archive via a hard link and authenticates the saved copy. It needs a filesystem supporting hard links. It buffers data in memory and fails on dumps over 128 MiB or two minutes. Reassess limits before growth. Authentication verifies integrity only. Test actual restores separately.

For recovery follow the isolated restore example in backend/readiness.mjs. Recreate the roles in an empty isolated cluster, authenticate the entire archive with unseal before supplying its bytes to pg_restore in one transaction, then enforce the [Phase 9A quarantine](PHASE_9A.md) before reconnecting clients. Never restore over the live database. Check withdrawn consent, revoked access and later student deletions against an independent record. A live restore workflow and off-device replication remain operational work.

## Verification

The disposable PostgreSQL and Chrome rehearsal passed 1,600 timed requests across eight institutes, cross-institute refresh checks, lost-response replay, onboarding and 20 page-width checks. A wrong key and a corrupted archive were rejected. Authenticated restore matched all tuition tables before quarantine. All 19 regression tests, restricted-owner migration, gateway adapter, offline Amplify login and both infrastructure checks passed. The local API returned healthy after refresh. No live cloud load test or physical camera test was performed.
