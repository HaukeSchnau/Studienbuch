# Preserve and synchronize an offline-created task

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

A task entered while offline shows at once, survives a cold start without network and, after
reconnecting, appears exactly once on another device signed in as the same student. Until then,
the offline device says that its change waits.

## Example

Given devices A and B are signed in as the same student and device A is offline
When the student enters a task on device A
And device A is terminated and cold-launched without network
Then the task is still visible on device A, and device B doesn't show it yet
When device A reconnects
Then exactly one matching task appears on device B

## Evidence contract

| Outcome                                  | Executable evidence                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------- |
| Offline creation updates local state     | The task shows on device A, which says "Offline, 1 Änderung wartet"                   |
| Process death does not lose the task     | After a cold start without network, device A still lists the task                     |
| Nothing leaves the offline device        | Device B lists no such task while device A is offline                                 |
| Reconnect converges to the second device | Device B lists the task once device A reconnects, and device A no longer says offline |
| Replay is idempotent                     | After both devices start again online, each lists exactly one matching task           |

## State

Initial state: Devices A and B share a signed-in student with no tasks, device A offline
Final state: One open task, stored and synchronized on both devices
Side effects: None beyond the run's own school and account

## Sources

- `offline-absence-survives-and-converges.md`, the same rule for an absence
- AGENTS.md, "It works offline" and "Hit every surface" (offline, two devices)
- `react-native:Studienbuch-Legacy/packages/app-mobile/maestro/flows/sync-lifecycle-network-reconnect.yml:15`
