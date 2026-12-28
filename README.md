# Classroom attendance · Phase 8 deployment preparation

The local pages use a same-origin API. The [AWS deployment guide](infrastructure/README.md) and [cost model](infrastructure/COSTS.md) cover the separate Amplify and API Gateway origins. No AWS resources have been created.
See the [local setup](backend/README.md) and [authentication and API guide](backend/API.md).
Build from this directory with `npm run build` before starting the backend.
Docker serves the allowlisted pages from a read-only mount of dist. If you
rebuild dist, recreate the API container to remount the generated directory.

Open http://localhost:3100/ after configuring a Cognito app client and local
membership. Missing credentials lead to a configuration message. There is no
developer login in the running service. The browser integration test runs a
separate temporary server with synthetic users and the local PostgreSQL database.

## Data and rollout

* Only the [administrator migration wizard](backend/MIGRATION.md) reads legacy
  browser data on request. Importing leaves the originals in place.
  An empty cloud roster does not mean a browser backup is empty.
* The main page reads history in pages of 500. Visible pages poll every 15 seconds.
  Focus or Refresh reconciles older changes. The dashboard fetches a selected day
  and builds CSV reports from the chosen institute's records.
* Attendance requires a connection. On a lost response the client retries once
  with the same event key. Check current status before entering another action.
  Student edits use optimistic versions. Archive preserves history.
* [Face attendance and kiosk setup](backend/FACES.md) is opt-in. This is
  a local pilot with synthetic tests. Keep manual attendance available.
  The original standalone files in tuition-attendance-demo-amplify-ready and
  historical ZIP files are unchanged. They are not part of this cloud build.
* Do not publish this preview to the live Amplify branch. The cloud build serves
  /login/ statically and calls API Gateway over HTTPS. Verify live
  Cognito redirects, token expiry, tenant onboarding, kiosk operation and migration
  before replacing the existing site. The legacy GitHub Pages ZIP workflow is separate.

See the [Phase 9A local readiness review](PHASE_9A.md) for the rehearsal, teacher invitations and recovery gates.

See the [Phase 9B Amplify Basic assessment](PHASE_9B.md) for the free-plan limits and workload calculator.

See [Phase 9C](PHASE_9C.md) for reduced polling, free-provider limits and encrypted local backup instructions.
