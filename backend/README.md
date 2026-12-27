# Local foundation · phases 1 and 2

The existing frontend still uses browser storage. This branch adds an isolated
PostgreSQL 17 environment and a TypeScript readiness endpoint. There are no
public data routes or cloud dependencies. Do not put real student data here.

## Start locally

Run from the repository root with Node 24+, npm, Docker Compose v2 and Chrome.
A local, ignored backend/.env has already been generated in the working copy.
For a fresh checkout, generate it once before starting Compose.

```sh
node --input-type=module -e "import {randomBytes} from 'node:crypto'; import fs from 'node:fs';fs.writeFileSync('backend/.env',fs.readFileSync('backend/.env.example','utf8').replace(/replace_\\w+/g,()=>randomBytes(24).toString('hex')),{mode:0o600,flag:'wx'})"
```

Keep those passwords for the lifetime of the volume. Changing an environment
file alone does not rotate existing PostgreSQL credentials.

```sh
npm run build
npm ci --prefix backend --ignore-scripts
docker compose --env-file backend/.env up -d --wait db
cd backend
npm run build
npm run migrate
npm test
cd ..
docker compose --env-file backend/.env up -d --build api
curl http://127.0.0.1:3100/health
```

Expect HTTP 200 and status ok. A failed database check returns 503.
For host development, use npm start from backend instead of the API container.
The browser test uses an ephemeral Chrome profile with synthetic records and
intercepted requests. It checks kiosk rendering only. It does not exercise
real cameras, consent or matching. To run database tests alone after migration,
use `node --env-file=.env --test dist/test/database.js` from backend.

Stop from the repository root with
`docker compose --env-file backend/.env stop`. The named volume persists.

## Database boundaries

* Local migration and test setup use postgres on tuition_local. Never use that
  role for API queries. Compose injects only the runtime password into the API.
  The migration runner records checksums under a transaction advisory lock.
  Append numbered SQL files. Never change a migration already applied.
* The runtime cannot read the three directory tables. A fixed-search-path
  membership function returns only the active role for the transaction.
  Ten business tables have forced row policies. Sensitive tables also omit
  runtime grants. Foreign keys include institute ID. The test creates two
  random institutes, then removes only its own synthetic rows.
* Pass only authenticated subjects to withTenant. The selected institute must
  match an active membership. Never expose SQL or database credentials to a
  browser. Session variables can be set by the trusted database client.
  Keep all statements within the supplied transaction client.
* This is tenant isolation, not complete role authorization. Before exposing
  data routes, enforce role permissions, field visibility, input validation,
  event sequencing, timestamp rules and audited correction workflows.
  Legacy records may have non-UUID IDs, incomplete timestamps or method admin.
  The future importer must map source IDs and normalize those records explicitly.
* Production will require separate provisioning and runtime roles, private
  networking, TLS, managed credentials, recovery tests and Cognito integration.
  The local bootstrap uses a PostgreSQL superuser and is not an RDS deploy script.
