# Phase 9A · Local readiness review

**Decision — continue with synthetic staging after separate spending approval. Hold real student onboarding.** The main recovery risk is restoring outdated permissions and consent. No AWS deployment, live identities, camera feeds or student records were used.

## Reproduce the rehearsal

With dependencies installed, Docker running, postgres:17-alpine cached locally and Chrome available, run from the project root.

```sh
npm run build
cd backend
npm run build
node readiness.mjs
node cloud-check.mjs
```

The rehearsal creates a disposable PostgreSQL 17 container on a random loopback port, uses generated credentials and closes the container in cleanup. The synthetic identity adapter exists only inside this test. The separate regression suite uses the configured local development database via npm test. Run npm run check in infrastructure for offline stack checks.

## Measured results

| Check | Final local run |
|---|---|
| Concurrent use | Eight synthetic institutes, 100 students each, one concurrent client per institute, five pooled API connections |
| Loopback HTTP | 1,600 successful timed requests at 267 requests/s. Median 25 ms, p95 65 ms, p99 98 ms |
| Write integrity | 400 check-ins, 400 repeated check-ins with identical keys, 400 check-outs. Exactly 100 persisted events per institute |
| Roster reads | 400 lists. Every returned student ID belonged to the expected institute |
| Browser retry | Dropped the first successful check-in response after commit. Automatic retry left exactly one additional event |
| Recovery | 268,383-byte custom archive in 163 ms. Created and restored a second database in 648 ms. All tuition table rows matched the backup state |
| Browser layout | Dashboard, admin, migration and kiosk pages at 320, 390, 768, 1024 and 1440 CSS pixels. No page-level horizontal overflow after fixes |
| Other verification | 19 regression tests passed. Offline Amplify build and login passed. Local stack checks validated 74 pilot and 83 production resources |

The short burst excludes seeding, login and browser rendering. It cannot establish AWS capacity or a latency guarantee. Chrome viewport checks do not cover real touch hardware, Safari, permissions, accessibility or camera reliability. The restore reused cluster roles and the same local environment. It does not measure RDS point-in-time recovery, backup retention, key recovery or failover.

## Recovery gate

The drill backed up an enrolled synthetic vector and paired kiosk, then withdrew the template and revoked the device on the source. The restore brought both back. Before reconnecting any restored database, the recovery operator should do the following.

1. Isolate the clone from application traffic. Preserve the original backup and source. Check roles, schema versions, policies, keys, row counts and the recovery timestamp.
2. Suspend memberships, invalidate pending invitations and kiosk credentials, and disable matching. Reconcile against a separately protected, current record of removals, revocations, student deletions and consent withdrawals. Without reliable evidence keep access suspended and require fresh consent and enrollment. The disposable test purges only synthetic templates from its clone and verifies attendance counts remain intact.
3. Reconcile attendance after the recovery timestamp against authoritative exports or staff records. Review each institute separately. Obtain sign-off before restoring staff access and re-pairing devices. Keep the old environment isolated for rollback and dispose of temporary copies under the retention policy.

A separate revocation record and automated quarantine for live restores remain outstanding. Rehearse RDS recovery in staging, including a lost-key scenario and verification of tenant permissions. Agree on acceptable data loss and downtime before selling recovery commitments.

## Onboarding and privacy

Provision the first administrator using the existing bootstrap process. In Admin records, enter a teacher’s verified Cognito email and generate an invitation. Share the code privately. The display clears after one minute. The code works once within 24 hours. The teacher enters it on the login page before signing in with the matching account. The application does not create Cognito accounts or send messages. The synthetic browser flow verified acceptance and that teacher controls exclude invitation management.

Before a pilot, exercise live sign-in, MFA, account recovery, staff removal, multi-institute selection, import reconciliation and export delivery. Assign support ownership, agree on retention and deletion terms, and test alerts and outage procedures. Billing and self-service subscription management remain outside this review.

Keep matching disabled by default and offer manual attendance. Confirm appropriate permission for minors, withdrawal handling and local privacy requirements with qualified counsel. Test actual lighting, camera quality, false matches and presentation resistance before enabling matching. Measure roster matching time at realistic sizes. Do not retain raw camera footage for these tests.

## Recurring cost

The [Mumbai cost model](infrastructure/COSTS.md) estimates $87.80/month for pilot or $286.46 for production before taxes and exclusions. A Single-AZ t4g.micro simulation at [$0.021/hour in the regional RDS price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/20261218175724/ap-south-1/index.csv) reduces the pilot estimate by $15.33 to $72.47/month at 730 hours. Run node infrastructure/costs.mjs to compare. The simulation leaves deployment defaults unchanged. Validate memory, connections, CPU credits and burst latency before downsizing.

NAT and its public address account for about $44.59/month in the pilot. Keep the existing network design until the complete sign-in and service traffic paths are tested. [Cognito PrivateLink guidance](https://docs.aws.amazon.com/cognito/latest/developerguide/vpc-interface-endpoints.html) identifies a restriction for user pools with domains. Avoid running both stacks continuously. Measure polling traffic before adding capacity. A visible single-page dashboard making six requests every 15 seconds for four hours on 26 days generates about 149,760 monthly calls before writes and pagination. Evaluate a tenant-specific change indicator with role checks and midnight refresh if polling dominates measured traffic.
