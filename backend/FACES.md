# Face attendance · local pilot

Use synthetic records during development. The working copy has an ignored,
random local FACE_KEY. Fresh installations should follow the README. The app
expects 32 random bytes encoded as 64 hexadecimal characters. Never put this
value in a frontend build, repository or log. Losing the key makes enrolled
templates unreadable. Do not replace it while data depends on it.

## Staff workflow

1. An administrator opens Admin records, enables face attendance and saves
   settings. Matching is disabled by default. Disabling it pauses recognition
   and enrollment without erasing templates.
2. Save the student first. In Students, select Edit. Verify permission, record
   a reference to the external consent record and choose a photo of one person.
   Do not type guardian details into the reference. Enroll or replace the face.
3. On the attendance page, Start camera and Identify now suggest a student.
   A staff member checks the result before recording attendance manually.
4. Withdraw consent in the student editor to delete the live template.
   Archiving also deletes it. Reactivation requires fresh enrollment.
   Attendance records and audit events remain. Historical backups, if created,
   require their own retention and deletion procedures.

## Dedicated kiosk

Use a managed device in a separate browser profile with no staff sign-in.
Generate a pairing code in administrator settings. Enter it at /kiosk.html
within ten minutes. Start the camera over localhost or HTTPS. The code is
single-use. The tab keeps a device credential for up to twelve hours.
Forget device clears the local credential. Use Manage devices → Revoke to
invalidate the credential server-side. Revocation is checked on every scan
and approximately every five seconds between frames. Hiding the tab stops
the camera. Re-pair after expiration.

Show one face at a time. Leave the frame for at least 1.4 seconds between
people. A match creates the next event for the institute's current date.
Scans within 30 seconds of the last event on that date are suppressed.
Unknown or ambiguous matches do not change attendance. After a network
failure confirm the latest event with staff before scanning again.

## Data and deployment boundaries

The bundled face-api models generate 128 values locally. The API receives
descriptors, never camera frames or photos. Transient probes are not persisted.
The server authenticates encrypted templates with AES-256-GCM using a fresh nonce
and binds them to the institute, student and model version. The consent reference,
time and enrolling user are metadata. Matching decrypts the active institute's
templates in process. Work is linear in roster size. Kiosks receive no roster,
scores, guardian details or historical records.

The distance cutoff of 0.5 and nearest-neighbor gap of 0.07 are pilot defaults.
Synthetic tests verify logic only. There is no liveness check. A photo or replay
could fool a camera. Use supervision and manual confirmation for disputed events.
Before commercial rollout evaluate real accuracy, lighting, latency, bias,
presentation-attack defenses, request throttling and device credential protection.
Use managed key storage with rotation and recovery, verify consent and retention
requirements, disable body logging throughout the deployment and rehearse
withdrawal handling after a database restore. Do not enable unattended production use.
