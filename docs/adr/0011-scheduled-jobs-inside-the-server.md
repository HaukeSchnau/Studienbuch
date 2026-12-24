# Scheduled jobs inside the server

Status: accepted 2026-10-28 ([D21](https://files.schnau.dev/html/studienbuch-roadmap/#D21)). The shard locks moved from Postgres to memory on 2026-12-24.

The WebUntis import, blob garbage collection, the demo refresh and retention cleanup run inside the server process, through Effect's `ClusterCron` on a `SingleRunner`. Its messages are in Postgres, so a slot that was waiting when the server stopped runs after the restart. A cron with `calculateNextRunFromPrevious` also catches up on every slot it missed, in order; the others go on from the current time. Either way, a slot older than the cron's `skipIfOlderThan`, a day by default, is skipped. `STUDIENBUCH_JOBS` picks the jobs a process runs, or `none`.

The runner's shard locks are in memory. They only guard against a second process on the same database, and there is none, because systemd stops the old server before it starts the new one. With the locks in Postgres, a database that didn't answer for 10 s made Effect give up every shard, interrupt the running jobs and run their slots again. Beta did that 405 times from 2026-12-16 to 2026-12-24. The price: `STUDIENBUCH_JOBS` alone can't split the jobs into a second process, because two processes with memory locks would both run every slot. A split has to bring the Postgres locks back.

A run that fails, or whose server is killed or stopped, still starts its slot again, so every job has to bear a repeat.

Any host that runs the server then runs the jobs, with no timers and no NixOS switch for a job change. The cost: `effect/cluster` is marked unstable and is Effect's most actively patched area. M0 runs a single `heartbeat` job on the real host before anything depends on it. The `cluster_*` tables migrate themselves and stay out of drizzle-kit.

Reasoning: [hosting.md, scheduled jobs](https://files.schnau.dev/html/studienbuch-roadmap/doc.html?f=design/hosting.md#scheduled-jobs-d21).
