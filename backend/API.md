# API guide

For the separate cloud origin and callback path see the [deployment guide](../infrastructure/README.md). The local API serves the built frontend on the same origin. Start it with the
[local instructions](README.md). The test suite injects synthetic identities
only inside the test process. The server has no test login or password bypass.

## Authentication

Without a pool and app client, protected endpoints reject credentials and
the standalone login screen is disabled. The tests cover offline signed JWTs
and an intercepted browser redirect flow. No live provider has been configured.

For a future authorized Cognito test environment, configure the three Cognito
variables shown in .env.example. Use a pool ID, public app client ID and the
HTTPS managed login origin without a trailing slash. Enable authorization code
flow with openid and email scopes. Register http://localhost:3100/login as
callback and logout URL for local testing. Restart Compose with backend/.env.
The /login page uses authorization code with PKCE and redirects to the
requested attendance page. The access token is held in sessionStorage for
navigation within this tab. No refresh token is stored. An expired session
requires sign-in again. Sign out clears local access across open tabs.
Application scripts can access sessionStorage. Review XSS defenses, CSP and
session storage before production. Use localhost consistently for callbacks.

To create the first **local** institute for an already verified new Cognito sub,
run from backend after build and migration. The bootstrap command requires the
local owner password and fails for an existing account.

    node --env-file=.env dist/src/bootstrap.js "<sub UUID>" "Admin name" "Institute name"

Send Authorization with Bearer and the Cognito access token. GET /api/v1/me/institutes
lists authorized choices. Supply X-Institute-Id when multiple memberships exist.
The server checks the selection and active role again within each transaction.
Only one pool is supported per database. Never repoint an existing database to
a different issuer without migrating identities.

## Routes under /api/v1

| Method and path | Access and request |
|---|---|
| GET /me | Current member and role |
| GET /students | Members. search, limit, offset. Admin can request archived=true |
| GET /students/:id | Members. Guardian fields restricted to admins |
| POST /students | Admin. name, cls, optional rollNumber, guardianName, guardianPhone |
| PATCH /students/:id | Admin. version required, optional student fields or active |
| DELETE /students/:id and POST /students/:id/restore | Admin. Preserve history |
| GET and PATCH /settings | Members read, admins write. faceMatchingEnabled, timezone, lateAfter (HH:mm), classDays (Sunday 0), absenceThreshold, checkoutRequired, contactName, contactEmail |
| POST /attendance/events | Members. studentId, action (checkIn or checkOut), idempotencyKey (UUID) |
| GET /attendance and GET /reports | Members. JSON daily records with events. start and end as YYYY-MM-DD, optional studentId, limit and offset. Defaults to today, 250 rows |
| GET /attendance/today and GET /attendance/:id/events | Members. Institute date or ordered event history |
| POST /attendance/:id/corrections | Admin. status Present or Late and reason. Event timestamps remain immutable |
| GET and POST /planned-absences | Members. studentId, startDate, endDate and optional note |
| DELETE /planned-absences/:id | Members |
| GET /alerts/absences | Members. Checks completed scheduled days over the past year, excluding planned absences |
| POST /members/invite | Admin. email. Returns a single-use code valid for 24 hours |
| POST /members/accept | Signed-in user. code and idToken with matching subject and verified email. Creates teacher membership |
| POST /students/:id/face-template | Admin. descriptor, consent set to true, reference |
| DELETE /students/:id/face-template | Admin. Withdraw and delete even if matching is disabled |
| POST /face-matches | Staff. descriptor. Returns studentId or null for confirmation |
| POST /kiosks/scan | Device only. descriptor and idempotencyKey UUID. Returns recorded, recent or unmatched |
| POST and GET /kiosks | Admin. POST label returns a ten-minute pairing code |
| POST /kiosks/pair | Single-use code returns a 12-hour device token |
| GET /kiosks/me | Device bearer token. Only device ID, label and readiness |
| DELETE /kiosks/:id | Admin. Immediately revokes pairing and device access |
| POST /migrations/preview | Admin. Sanitized backup, optional applySettings and links array of source and target IDs. Returns counts, conflicts, choices and confirmation if eligible |
| POST /migrations | Admin. Same payload plus confirmation and backupConfirmed set to true. Returns a committed batch receipt |
| GET /migrations/:id | Admin. Read a completed batch report within the selected institute |

Use JSON request bodies. Reuse the same UUID only for retries of the same event.
On 409 refresh the affected record before another action. On 401 authenticate
again. On 403 verify membership and role. On 503 retry transient operations
with backoff. Do not automatically replay non-idempotent creates.

Invitation delivery is manual. Protect codes like passwords and keep request
bodies out of logs. No email is sent. Cloud exports,
live provider testing and production secret rotation still require a staging environment. CDK defines API Gateway throttling and Secrets Manager resources. Before
deployment verify Cognito callback URLs, revocation and session expiry against
the real pool and replace local owner bootstrap with least-privilege provisioning.
