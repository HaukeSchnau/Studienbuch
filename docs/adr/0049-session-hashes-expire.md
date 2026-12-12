# Session hashes expire

Status: accepted 2026-12-12

[ADR 0031](0031-account-deletion-leaves-token-hashes.md) kept each `deleted_session` row forever, because a device may come back after any time, and `ended_session` kept its rows until the account went. The Urbs legal thread ruled on 12.12. that a bare SHA-256 of a token still counts as personal data at the low end, so keeping it without a limit isn't defensible, and the privacy notice names each limit. So each table now dates its rows, and the hourly `retention` job deletes them (`Deletion.forgetSessions`):

- an `ended_session` row 90 days after the console ended its session (`ended_at`);
- a `deleted_session` row 13 months after the deletion or removal wrote it (`deleted_at`). A row that an account's deletion moves from `ended_session` starts its 13 months at the deletion.

Rows written before the migration count from the migration.

What this costs: a device that comes back more than 13 months after its account was deleted or it was removed keeps its copy, as one whose session simply expired does, and so does a device the console signed out more than 90 days before its account was deleted. The texts that promised the wipe without a limit say "innerhalb von 13 Monaten" now.

This supersedes ADR 0031's "They don't expire" and its "until then the row … goes with it".
