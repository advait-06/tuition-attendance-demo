# Local foundation · phases 1 through 8

The root frontend uses this API. This branch adds an isolated
PostgreSQL 17 environment and a protected TypeScript API. See [API guide](API.md) for sign-in, roles and routes.
Local tests require no AWS account. Do not put real student data here.

## Start locally

Run from the repository root with Node 24+, npm, Docker Compose v2 and Chrome.
A local, ignored backend/.env has already been generated in the working copy.
For a fresh checkout, generate it once before starting Compose.

```sh
node --input-type=module -e "import {randomBytes} from 'node:crypto'; import fs from 'node:fs';fs.writeFileSync('backend/.env',fs.readFileSync('backend/.env.example','utf8').replace(/replace_\\w+/g,()=>randomBytes(24).toString('hex')).replace('FACE_KEY=','FACE_KEY='+randomBytes(32).toString('hex')),{mode:0o600,flag:'wx'})"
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
curl --retry 5 --retry-all-errors -fsS http://127.0.0.1:3100/health
```

Expect HTTP 200 and status ok. A failed database check returns 503.
For host development, use npm start from backend instead of the API container.
The browser test uses an ephemeral Chrome profile with synthetic records and
three browser contexts connected to the real local database. It tests kiosk pairing, enrollment and withdrawal with synthetic descriptors. It never opens a physical camera. To run database tests alone after migration,
use `node --env-file=.env --test dist/test/database.js` from backend.

Stop from the repository root with
`docker compose --env-file backend/.env stop`. The named volume persists.

## Database boundaries

* Local migration and test setup use postgres on tuition_local. Never use that
  role for API queries. Compose injects the runtime password and the local face key into the API.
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
* Role checks run in the API. Kiosk credentials cannot list students through the API.
  See [face attendance](FACES.md) for device permissions and key handling. See [migration](MIGRATION.md) for the administrator import workflow.
  Legacy records may have non-UUID IDs, missing timestamps and method admin.
  Preserve the source identities when mapping them into this schema.
* Production will require separate provisioning and runtime roles, private
  networking, TLS, managed credentials, recovery tests and Cognito integration.
  The [cloud operator](../infrastructure/README.md) uses a separate non-superuser owner. The local Docker bootstrap still uses postgres.
