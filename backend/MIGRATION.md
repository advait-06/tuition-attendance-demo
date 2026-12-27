# Browser migration runbook

## Local status

Phase 7 is a local preview for synthetic data. No live records were moved.
Use the setup in README.md. A configured Cognito account and active administrator
membership are required for interactive use. The automated tests create their own
temporary identities. Run npm test from backend after building the root frontend.

## Before a real cutover

1. Inventory every device, browser profile and website address used to take
   attendance. Pick a primary backup and label other snapshots by date and source.
   Pause entry in the old application while making and checking each snapshot.
2. Save an original JSON backup from each browser. The older app has a Download
   backup action. Alternatively, after an approved deployment at the original
   website address, open **Administrator settings → Import browser data**.
   Use **Check this browser** to select IndexedDB or legacy localStorage.
   Localhost cannot read storage belonging to an Amplify address. A new domain,
   browser or device requires the original backup file.
3. The wizard reads IndexedDB database `classroom-attendance-persistent-v2`,
   store `items`, key `state`, and separately reads localStorage key
   `classroom-attendance-pages-demo-v1`. It does not combine sources, create a
   missing database or write to these stores. Select one snapshot at a time.
4. Choose **Download original JSON**. Verify the file actually exists, can be
   opened and contains the expected students and dates. This is an unencrypted
   local copy that can include student and guardian details, photographs and
   biometric descriptors. Use restricted encrypted storage. Do not commit it,
   email it or place it in the web directory. Work only on separate copies.
5. Confirm the destination name and UUID. Check the institute timezone. Before
   a production run, verify the database recovery point and rehearse restoration
   separately. The client never deletes local records.

## Preview and commit

* Confirm the download. The settings checkbox is off by default. Enabling it
  replaces only supplied contact, checkout, class day and threshold fields.
  It does not create logins, change roles, import face templates or enable matching.
* Preview sends allowlisted fields to the API. Original photos, descriptors and
  legacy consent flags stay on the source device. Review the local re-enrollment
  list before leaving. Obtain fresh consent and enroll separately where appropriate.
* Review counts and inferred times. Dates and Present/Late statuses are preserved.
  Offset timestamps retain their instant. For events with only a clock value,
  the date and institute timezone determine the instant. Missing, invalid or
  ambiguous clock values and nonalternating event sequences block the batch.
  Missing creation timestamps use the import time. Legacy admin events map to
  manual events, with original attribution kept as a label.
* Repeated IDs map to prior rows. A matching name or class and roll number can
  suggest an existing student. Verify the person independently before linking.
  Linking keeps the cloud profile. Never link different people to clear a warning.
  Unresolved matches, conflicting histories and overlapping student days block
  the batch. Review against the original and correct a working copy only.
  Preserve source IDs. If distinct students cannot be disambiguated, stop for
  administrator review. The UI lists up to 100 conflicts per pass.
* Preview again after changes. Check the confirmation and choose **Import records**.
  The tool rereads the selected source, and the server repeats validation. The
  confirmation is bound to the user, institute, data and proposed changes.
  A service restart invalidates outstanding previews. On timeout, preview the
  same snapshot and options again. A completed identical import returns its
  original receipt. It does not insert the data a second time.

## Reconcile and recover

Download the report. Keep its batch ID, destination and counts with the source
inventory. Compare the new totals with the pre-import baseline, allowing for
reused rows and linked students. Check the earliest and latest days, multiple
check-in/out sequences, planned absences, guardian details, archived students
and exports from a second device before reopening attendance.

The database commits the batch, mappings, records, settings and audit event
together. A write failure rolls back the entire batch. A report is evidence of
the import, not a backup of its data or a live audit of subsequent edits.
There is no one-click undo for a committed batch. If a wrong import is confirmed,
pause writes, retain the report and reconcile against an isolated restore.
Never restore a whole shared database over other institutes.

## Limits before AWS deployment

The local API accepts up to 16 MiB of sanitized JSON per migration request,
10,000 students, 50,000 attendance days, 128 events per day and 20,000 plans.
The client holds the source and preview in memory. Large files may exceed
device capacity. Requests above the limit are not partially imported. For larger
institutes implement staged uploads and a background worker before cutover.
Validate production gateway limits separately. The preview signing key is
process-local. A multi-instance deployment needs a shared managed signing key
or persisted short-lived preview state. Disable payload logging at every layer.
