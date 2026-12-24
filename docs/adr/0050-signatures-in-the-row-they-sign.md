# Signatures live in the row they sign

Status: accepted 2026-12-24 (Hauke)

A signature is a line a parent or teacher draws on the student's device, and the day they drew it. It is an optional field of the row it signs, `Absence` first and `Grade` next, as SVG path data on a fixed 1000 by 350 box. `Signature.fromPoints` drops the points a line doesn't need and simplifies further until the drawing fits 6,144 characters. A whole term missed takes about 13 KB, so the row still has room for two of the largest signatures within the 32 KiB of plaintext a sealed row may hold. The signature is sealed, pushed, refused and deleted with its row, so it needs no storage, no upload and no server change.

The order of the signers lives in the data. A teacher signs after the parent, and their signature names the parent's (`follows`). `Absence.signers` counts it only while that parent's signature is still there, unless the student is of age. The mutator checks no order, so two devices that sign at once end alike, whichever command arrives first, and no replay refuses a signature somebody drew.

A drawing proves nothing about who drew it. So the row keeps no time of day, speed, pressure or name, which the legal thread made the condition for the notice's paragraph on signatures (D139), and no text in the app says that a signature was checked.

Rejected: signatures as encrypted blobs beside the row, as photos will be. A drawing takes about 2 KB, and a blob would add a bucket, an upload and a state where the row arrives before its signature.
