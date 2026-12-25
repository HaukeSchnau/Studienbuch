# Keep the local schedule available when substitutions are old

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

The device never fetches substitutions itself. The server imports them from the school, and the
device syncs the imported lessons and shows them from its own database, online or offline. When the
import's last read is more than an hour old, the agenda and Meine Woche keep every lesson and add the
Stand: when the data was read, and that newer substitutions may be missing. Offline, it says they
show only once the device is online again. From 22:00 to 06:00 the import sleeps, so the Stand shows only
if it was that old at 22:00 already. If the last read lies more than ten minutes ahead of the
device's clock, the same place says that the clock is behind and the day may be wrong.

## Example

Given a demo student whose school's last import read was at 07:40 today
When the student opens the Übersicht offline at 10:00
Then today's lessons show with their times and changes
And "Stand: heute, 07:40" shows with "Neuere Vertretungen siehst du erst, wenn du wieder online bist."

## Evidence contract

| Outcome                                | Executable evidence                                                                      |
| -------------------------------------- | ---------------------------------------------------------------------------------------- |
| The local schedule stays               | Today's lessons show with their times, subjects and changes                              |
| An old Stand is named                  | The line under the day reads "Stand: heute, 07:40"                                       |
| Offline, the hint says when it updates | "Neuere Vertretungen siehst du erst, wenn du wieder online bist." and the "Offline" chip |
| Online, the hint says what may be off  | Online with the same Stand: "Neuere Vertretungen fehlen vielleicht."                     |
| A fresh Stand stays quiet              | With a read under an hour old, or at night after the evening's last read, none shows     |
| An old Stand shows at night            | At 22:30, with a read from two days before, the line names that day                      |
| A clock that is behind is named        | A day behind the last read, the line reads "Die Uhr deines Geräts geht nach"             |

## State

Initial state: A demo student with today's lessons synced, the import's last read at 07:40, the device offline at 10:00
Final state: Unchanged
Side effects: Network state is fixture-controlled and restored afterwards

## Sources

- `packages/core/src/timetable/Timetable.ts` (`age`, `staleAfter`)
- `packages/domain-ui/src/timetable/AgendaItem.ts` (`staleStand`)
- `packages/domain-ui/src/timetable/StandFoot.tsx`
- Roadmap M2.6: freshness shown when offline
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/models/agenda_store.dart:54`, which refreshed
  substitutions on the device when the app came to the foreground
