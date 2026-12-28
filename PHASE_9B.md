# Phase 9B · Can the complete application run free?

**No for the current architecture and recovery requirements.** Continue local testing. Keep the existing site and data intact. Basic is a potential target for a synthetic demo after porting. It cannot guarantee uninterrupted attendance or the existing recovery window. No account, billing, regional availability or deployed workload was inspected.

## Feature assessment

| Current requirement and implementation | Amplify Gen 3 Basic assessment |
|---|---|
| Existing routes, dashboard, admin, reports, student management, CSV and local face detection | Static files can be reused. The current amplify.yml builds a static site. build.mjs expects API Gateway and Cognito. Switching plans alone cannot supply these endpoints. |
| Centralized RDS PostgreSQL, backups and recovery | Basic includes managed PostgreSQL. Separately provisioned RDS and its networking remain billable. infrastructure/stack.ts configures 35 days of retention. Basic includes no point-in-time recovery. Pro offers 7 days and Pro Plus 14. Manual exports cannot restore arbitrary points between exports. |
| Staff login, invitations and tenant isolation | Managed sign-in and PostgreSQL policies are candidates. Adapt Cognito PKCE, verified email, subject mapping, roles and revocation. backend/src/schema.ts creates a restricted login and db.ts sets transaction-scoped identity. Verify equivalent permissions on the managed connection before moving any data. Do not expose privileged database access to browsers. |
| Shared attendance, check-in/out, settings, absences, reports and imports | Preserve server validation, transactions, idempotency, correction history and import reconciliation. A hosted server adapter and connection changes would be needed to replace the existing Fastify Lambda and API Gateway deployment. A generic data API alone does not implement these routes. |
| Kiosk pairing, scan authorization and matching | Preserve server-side credential checks, encrypted templates, consent deletion, key recovery and cooldowns. Never distribute matching keys or full template rosters to browsers. Server CPU, timeouts and roster growth require measurements. |
| Existing browser migration and recovery | Keep local backups and preview before commit. Verify duplicate prevention and restore quarantine from Phase 9A. No student data should be used in a feasibility demo. |

[Amplify plan comparison](https://aws.amazon.com/amplify/pricing/) lists recovery windows, VPC restrictions and compute limits. [AWS metering rules](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html) distinguish CDN requests from backend compute. CloudWatch logs, Route 53 and separately connected services can incur charges. Existing hosting does not establish Gen 3 enrollment or remaining allowances.

## Monthly workload model

From the repository root run `node infrastructure/amplify-basic.mjs` or supply hours per day, operating days and simultaneous dashboard/kiosk pairs, e.g. `node infrastructure/amplify-basic.mjs 6 25 3`. The local calculator checks the source polling intervals. It makes no AWS calls.

| Daily use over 26 days | Pairs | Approximate polling requests | Backend capacity hours at 0.5 to 1 BCU |
|---|---:|---:|---:|
| 2 hours | 1 | 112,320 | 27.08–54.17 |
| 4 hours | 1 | 224,640 | 53.08–106.17 |
| 4 hours | 5 | 1,123,200 | 53.08–106.17 |
| 8 hours | 1 | 449,280 | 105.08–210.17 |

One visible dashboard issues six requests per 15 seconds for a single page of results. A running camera checks authorization roughly every five seconds, subject to inference and network delay. Each day assumes one overlapping session across institutes plus five minutes until sleep. Distinct operating windows increase awake time. Concurrent clients increase load without multiplying shared awake hours. These estimates omit scans, logins, writes, other pages, pagination, retries and builds.

Basic allows 100 BCU-hours per backend. At minimum capacity that buys at most 200 awake hours. Eight hours on 26 days exceeds this even before sleep delays. For a 24/7 backend, 730 hours at minimum capacity consume 365 BCU-hours, exceeding even Pro's included 300. Basic pauses exhausted compute until the next billing cycle. The application intentionally blocks unsynchronized writes.

The one-million CDN allowance applies only to requests delivered through the CDN. Count proxied API traffic there only if the chosen routing uses it. The calculator also divides the full five vCPU-hour hosting budget by the request count for an optimistic per-request CPU ceiling if every call runs hosted server code. This is CPU time, not measured latency. Builds share that allowance. Measure memory, 100 GB delivery, and 1 GB-month database storage including indexes, audit logs and historical events separately. A small logical backup is not a database size measurement.

## Decision before any migration

If RDS and the recovery window remain required, retain the current design and budget for separate services. If requirements change, prototype only with synthetic identities and a separate database. First confirm the target region and plan. Then verify least-privilege connections, tenant policies, consent withdrawal, device revocation, import retries and exports. Test a full operating schedule and record usage before estimating cost. A scheduled external backup system would require its own cost, retention and restore assessment. Never reduce revocation checks or disable isolation to fit a quota.
