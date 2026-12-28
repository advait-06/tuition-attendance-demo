# Phase 9D · Gen 3 and Neon preview

This branch targets the existing Amplify Gen 3 **preview** environment. Keep main on the working site until a separate pilot is verified. Never put real students or biometrics in the prototype. No paid resources are required to package it locally.

## Deployment contract

Gen 3 reads amplify.jsonc. The official Node adapter packages the same static frontend and a same-origin Fastify server. The server handles /login, /auth.js, /api and /health. Existing CDK and amplify.yml files describe a different deployment path. There is no automatic CDK deployment, database migration, account creation or browser import. This preview does not use the Amplify database administrator connection.

Missing runtime configuration gives a setup notice and HTTP 503 for data and readiness. An invalid database or unsafe runtime role prevents startup. The preview must not replace production in either condition. A green build alone does not establish database readiness.

Run from the root with Node 24 or later.

```sh
npm ci --ignore-scripts
npm ci --prefix backend --ignore-scripts --include=dev
npm run build:preview
cd backend
node preview-check.mjs
node readiness.mjs
```

The preview check exercises the packaged server without credentials. The second check needs Docker and Chrome and runs against disposable PostgreSQL, with synthetic identities. Neither certifies live Neon or Cognito behavior.

## Activation gates

1. Use a separate [Neon Free](https://neon.com/pricing) project for synthetic data. Confirm region, quota and plan first. Use a direct endpoint with certificate validation. Create the restricted runtime login through SQL migrations. [Neon console roles can carry administrator privileges](https://neon.com/docs/manage/roles). Never grant the runtime an owner role to resolve a migration error.
2. In a private operator environment outside the checkout set NEON_HOST, NEON_DATABASE, NEON_API_PASSWORD (random, at least 32 characters), NEON_OWNER, NEON_OWNER_PASSWORD and PREVIEW_DB_CONFIRM equal to the exact approved preview host. From backend run `node preview-db.mjs migrate` then `node preview-db.mjs verify`. Keep owner credentials off Amplify and GitHub. Verify schema replay, tenant isolation and role permissions on Neon before loading data.
3. Retain Cognito access-token checks and verified email matching. Configure a separate public user-pool app client with authorization code PKCE, openid and email, MFA, restricted enrollment and the exact stable HTTPS preview origin plus /login as callback and logout. No client secret. Use a verified administrator subject with `node preview-db.mjs bootstrap SUBJECT_UUID "Test Admin" "Synthetic School"` once. No browser-selected identity or institute can bootstrap access.
4. Only after restricting deployments to trusted reviewed code, set server runtime variables NEON_HOST, NEON_DATABASE, COGNITO_USER_POOL_ID, COGNITO_CLIENT_ID, COGNITO_DOMAIN and secret variables NEON_API_PASSWORD, FACE_KEY and PREVIEW_KEY. The last two must each be independently generated 32-byte secrets encoded as 64 hex characters. Protect and separately escrow them. Never expose these to static files, untrusted PR builds or fork previews. Use distinct identities and secrets for every environment.
5. Confirm /health, login and logout, two independent institutes, teacher invite, attendance retries, reports, kiosk revocation, consent withdrawal and migration reconciliation with synthetic records. Verify approved off-device backup, restore quarantine and independent revocation history. The local Compose backup script does not protect Neon. Keep the original browser data and backups intact. Never import from a different origin by copying session tokens.

## Cost and availability

[Amplify Basic](https://aws.amazon.com/amplify/pricing/) has capped compute and delivery. External PostgreSQL does not eliminate hosting CPU or memory use. [Logs and connected AWS services](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html) are separately metered. [Cognito pricing](https://aws.amazon.com/cognito/pricing/) depends on features, usage and messaging. No paid fallback or automatic upgrade is implemented. A strict zero-spend requirement means stopping at free limits. The Neon Free restore window does not match the RDS design. Do not promise continuous service or 35-day recovery on this prototype.
