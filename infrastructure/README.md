# Classroom AWS deployment guide

**Prepared locally. No deployment or AWS account changes.** The two CDK profiles
describe independent environments in Mumbai (ap-south-1). The existing Amplify
site is outside the stack. Use one isolated pilot before considering production.
See [estimated monthly charges](COSTS.md).

| Component | Pilot | Production |
|---|---|---|
| PostgreSQL 17 | db.t4g.small, Single-AZ | db.t4g.medium, Multi-AZ instance |
| Encrypted gp3 | 20 GB, grows to 100 GB | 50 GB, grows to 250 GB |
| API database access | Direct verified TLS | RDS Proxy, TLS required |
| Lambda | Node.js 24, 1 GiB, 28 seconds, 5 concurrent | Same, 25 concurrent |
| Private networking | Two AZs, one NAT | Two AZs, NAT in each |
| Database retention | 35 days | 35 days |

The profiles have separate databases, pools, secrets and encryption keys.
Deploying production does not copy pilot data. Reserve independent AWS accounts
for production where possible. Revisit the two-AZ design, quotas and CIDR
10.72.0.0/16 before connecting existing networks.

## Local checks with no deployment

Use Node 24, npm and Docker. Run from the repository root.

```sh
npm ci --prefix backend --ignore-scripts
npm ci --prefix infrastructure --ignore-scripts
npm run build
npm run build --prefix backend
npm run check --prefix infrastructure
cd infrastructure
npm run synth -- -c tier=pilot -o cdk.out-pilot
npm run synth -- -c tier=production -o cdk.out-production
node costs.mjs
```

Synthesis packages the functions locally and generates CloudFormation JSON.
It requires no account lookups. The two templates are generated under
`cdk.out-pilot` and `cdk.out-production`. The CDK assets and template must
travel together. Do not manually submit the JSON without publishing the assets.
The check script verifies security groups, encrypted private storage, retained
secrets, API access, MFA, role separation, and profile differences. Static
checks cannot establish regional availability, IAM permissions or service quotas.

From backend, run `node owner-check.mjs` with the postgres:17-alpine image
already present to test the owner role, schema replay and Lambda HTTP API v2
adapter in an ephemeral container. Run `node cloud-check.mjs` for a synthetic
Amplify login with all network requests intercepted. Follow the [backend guide](../backend/README.md)
for the full integration suite. The local API container must be recreated after
a frontend rebuild if the dist mount still points to the previous directory.

## Trust boundaries and prerequisites

* VPC data subnets have no public route. API and operator Lambdas run in
  application subnets with HTTPS egress. Only the operator can use the database
  owner credential. Production staff requests reach PostgreSQL through the
  proxy. The operator connects directly for schema changes. Set a budget, verify
  available concurrency reserves including the single operator slot, and confirm
  instance and proxy support. Refresh the checked-in [Mumbai RDS CA bundle](https://truststore.pki.rds.amazonaws.com/ap-south-1/ap-south-1-bundle.pem)
  before expiry. See [RDS TLS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html).
* API Gateway checks Cognito JWTs and the openid scope for staff. The backend
  verifies tokens again and checks active institute membership per transaction.
  Only GET /health, POST /api/v1/kiosks/pair, GET /api/v1/kiosks/me and
  POST /api/v1/kiosks/scan omit the gateway JWT authorizer. Device routes
  enforce codes or device tokens in Lambda. CORS permits one literal HTTPS
  frontend origin. See [HTTP API authorizers](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html).
* Four retained Secrets Manager entries contain the owner login, runtime login,
  face key and import confirmation key. Lambda reads secrets at runtime and
  refreshes its cache after five minutes. The KMS key rotates independently.
  Never regenerate the biometric secret without a tested re-encryption and
  recovery plan. Coordinate PostgreSQL password rotation with Secrets Manager
  and proxy clients. Changing a stored password alone does not rotate the DB.
* The cloud wizard limits sanitized JSON to 2 MiB to leave headroom for
  [Lambda invocation envelopes](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html).
  Large migrations need a separate staged importer. The private versioned S3
  bucket is reserved for controlled recovery files. Current objects expire after
  30 days and noncurrent versions after 7 more. There is no automatic export
  job or application bucket access. S3 is not the RDS backup mechanism.

## Future rollout only after cost and deployment approval

1. Confirm the AWS account, region, exact staging origin, projected load, recovery
   targets and alarm recipient. Verify the live Amplify branch and any GitHub
   Pages workflows before pushing. Use a separate staging branch with no
   automatic production promotion. Do not use a wildcard callback or a shared
   preview domain controlled by another user.
2. Set AWS_PROFILE and AWS_REGION, then verify the caller with
   `aws sts get-caller-identity`. If authorized and the environment is not
   bootstrapped, use a reviewed CDK bootstrap role scoped to the target account.
   Bootstrapping creates resources. Review the generated change set and IAM
   permissions before deployment. Example commands from infrastructure follow.
   Use the same tier for every command. The example creates only the pilot.

```sh
export AWS_REGION=ap-south-1
export ORIGIN=https://your-staging-host.example
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
# Only if an approved CDK bootstrap is needed
npx --no-install cdk bootstrap "aws://$ACCOUNT/$AWS_REGION"
npm run package
npx --no-install cdk diff Classroom-pilot -c tier=pilot --no-change-set
npx --no-install cdk deploy Classroom-pilot -c tier=pilot --parameters "FrontendOrigin=$ORIGIN" --require-approval any-change
```

3. Record the stack outputs. Subscribe the chosen operations recipient to
   AlertTopic and confirm delivery. Five alarms cover API 5xx, function errors,
   throttles, RDS CPU and low free storage. Access logs include request ID,
   route pattern, duration and status only. API, operator and access log groups
   retain 30 days. Never enable request-body logging on biometric or import routes.
4. Grant a restricted deployment operator permission to invoke OperatorName.
   There is no HTTP route for it. Run schema migration explicitly after initial
   creation and after reviewed schema changes. Use a protected directory for
   local operator files. Check the CLI metadata for FunctionError and the output
   for migrated true. A transport status of 200 alone does not prove success.

```sh
umask 077
aws lambda invoke --function-name "$OPERATOR_NAME" --cli-binary-format raw-in-base64-out --payload '{"operation":"migrate"}' /tmp/classroom-migration-result.json
curl --fail "$API_ORIGIN/health"
```

5. In the new Cognito pool create a staff account with a verified email and
   complete authenticator-app MFA. Retrieve that exact user's sub from Cognito.
   Invoke the operator once with a protected file containing
   `{"operation":"onboard","sub":"<verified UUID>","name":"<admin name>","institute":"<institute name>"}`.
   Use the same invocation format with `--payload fileb://onboard.json`.
   This creates a new institute and its first administrator. It rejects an
   existing sub. Use a synthetic institute for staging. Never expose the
   operator through a frontend. Teacher invitations still require a Cognito
   account and the existing membership acceptance flow.
6. Configure the existing Amplify hosting staging branch with the following
   **public** build variables. The repository's amplify.yml runs
   `node build.mjs --amplify` and publishes only dist. Local `npm run build`
   remains same-origin. The cloud build refuses missing or non-Mumbai endpoints.

| Amplify variable | Stack output |
|---|---|
| PUBLIC_API_ORIGIN | ApiOrigin |
| PUBLIC_COGNITO_DOMAIN | CognitoDomain |
| PUBLIC_COGNITO_CLIENT_ID | ClientId |

7. Preserve /, /index.html, /admin.html, /migration.html, /kiosk.html, /models
   and /vendor as static paths. Serve /login/ from /login/index.html with the
   query string intact. Remove broad SPA rewrites that swallow these files on
   staging. Verify the [authorization code and PKCE callback](https://docs.aws.amazon.com/cognito/latest/developerguide/authorization-endpoint.html)
   and logout destination are exactly the frontend origin plus /login/.
   Keep database passwords, AWS access keys and biometric secrets out of Amplify.
8. Verify the actual account deployment before any cutover. Test two tenants,
   real MFA, role revocation, CORS preflight, device pairing, concurrency,
   token expiry, proxy connections, migration retries, timeouts, backup restore
   and alarm delivery. Validate the [biometric safeguards](../backend/FACES.md)
   and [migration runbook](../backend/MIGRATION.md). The deployed browser store
   remains tied to its original hostname. Do not enable unattended face use
   or import real records until the pilot and recovery review pass.

## Recovery and rollback

The encrypted RDS instance has deletion protection, retained automated backups,
a final snapshot policy and a daily backup window at 19:00–19:30 UTC. Minor
maintenance is scheduled for Sunday 20:00–20:30 UTC. Multi-AZ failover does
not undo application errors. See [backup retention](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.BackupRetention.html)
and [point-in-time restore](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIT.html).

For a drill, authorize a separate private restore instance at a known timestamp.
Keep the original online and isolate restored credentials, keys and network
access. Verify the restored schema, tenant policies, sample counts, event
sequence and consent withdrawals. For one institute, reconcile only its rows
through a reviewed transaction. Never redirect other tenants to an older snapshot.
Record measured recovery time and data loss. Retire the temporary instance only
after approval. KMS keys, secrets, Cognito identities and MFA require separate
recovery planning. RDS snapshots do not include those resources.

Keep the prior Amplify artifact and CDK revision. For a faulty release freeze
writes, check schema compatibility, restore the last compatible application
revision, and use a forward database fix. Never switch live cloud writes back to
IndexedDB. Destruction protection and retained resources mean deleting a stack
is neither a rollback plan nor a guarantee that charges cease.
