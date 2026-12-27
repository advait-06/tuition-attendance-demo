# Classroom attendance · Phase 5 local preview

The main attendance page and administrator dashboard use a same-origin API.
See the [local setup](backend/README.md) and [authentication and API guide](backend/API.md).
Build from this directory with `npm run build` before starting the backend.
Docker serves the allowlisted pages from a read-only mount of dist. If you
rebuild dist, recreate the API container to remount the generated directory.

Open http://localhost:3100/ after configuring a Cognito app client and local
membership. Missing credentials lead to a configuration message. There is no
developer login in the running service. The browser integration test runs a
separate temporary server with synthetic users and the local PostgreSQL database.

## Data and rollout

* The root pages never read, delete or migrate IndexedDB. Earlier records remain
  tied to their original browser and origin until an explicit Phase 7 import.
  An empty cloud roster does not mean a browser backup is empty.
* The main page reads history in pages of 500. Visible pages poll every 15 seconds.
  Focus or Refresh reconciles older changes. The dashboard fetches a selected day
  and builds CSV reports from the chosen institute's records.
* Attendance requires a connection. On a lost response the client retries once
  with the same event key. Check current status before entering another action.
  Student edits use optimistic versions. Archive preserves history.
* This preview is manual attendance only. The kiosk route shows an unavailable
  message until the secure biometric workflow is ready. No image is collected.
  The original standalone files in tuition-attendance-demo-amplify-ready and
  historical ZIP files are unchanged. They are not part of this cloud build.
* Do not publish this preview to the live Amplify branch. Hosting must route
  /login, /auth.js and /api/v1/* to the same trusted backend origin. Verify live
  Cognito redirects, token expiry, tenant onboarding, kiosk operation and migration
  before replacing the existing site. The legacy GitHub Pages ZIP workflow is separate.
