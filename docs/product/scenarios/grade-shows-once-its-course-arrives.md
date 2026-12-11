# Show a synced grade once its course arrives

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

A device syncs rows per space, each space from its own version cursor, so the student's grades (in
their notebook) and the courses they belong to (in the school) can arrive in either order. A grade
whose course the device doesn't hold yet waits out of sight. Once the course's row arrives, Noten
shows the course with the grade in it, once, with no repair by anyone. Syncing again changes
nothing, because every row has one id in its space.

## Example

Given device B, unlocked, holds the student's term and course choice with Chemie, but not Chemie's row
When a Chemie grade from device A reaches B before Chemie's row does
Then Noten on B doesn't list Chemie and shows no error
When Chemie's row arrives
Then Noten on B lists Chemie once, with the grade inside, and another sync changes nothing

## Evidence contract

| Outcome               | Executable evidence                                                                 |
| --------------------- | ----------------------------------------------------------------------------------- |
| The grade waits       | With the grade but not the course on B, Noten lists no Chemie                       |
| The course arrives    | Noten on device B lists "Chemie" under "Kurse"                                      |
| The grade shows in it | Chemie's page on device B lists the grade device A saved                            |
| Nothing doubles       | After another sync, Noten lists Chemie once, and Chemie's page lists the grade once |

## State

Initial state: Devices A and B share a signed-in student whose term choice includes Chemie; B is unlocked and lacks Chemie's row and the grade
Final state: Both devices hold the course and the grade once
Side effects: Uses a test school and student per run

## Sources

- `apps/app/src/features/grades/Gradebook.ts` (`terms`: a course the device lacks isn't listed)
- `packages/sync/src/client/Replication.ts`
- `react-native:Studienbuch-Legacy/packages/app-mobile/src/utils/snapshot-recovery.ts:103`, where
  legacy's event replay fetched a missing course and retried the event once
