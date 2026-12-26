# Adapt primary navigation to the available width

Status: accepted
Platforms: Web
Confidence: established

## Rule

The four tabs stay reachable at every width. On the web, a window narrower than 768 px shows them in
a bottom bar, and a wider one in a side rail with the student's name at its foot, which leads to
Profil. From 1100 px the rail shows each tab's name beside its icon, below that under it. Beside the
rail the Übersicht has no greeting and no button to Profil. Resizing across these widths keeps the
open tab. iOS uses the system's tab bar, Android our bottom bar at every width. A second press on the
open tab scrolls it to the top, or leads back to it from a page above it.

## Example

Given a student on the Übersicht in a 390 px wide browser window
When the window grows to 1280 px
Then a side rail holds Übersicht, Meine Woche, Noten and Profil, and "Lena" at its foot
And the Übersicht is still open and selected, and the bottom bar is gone

## Evidence contract

| Outcome                            | Executable evidence                                                   |
| ---------------------------------- | --------------------------------------------------------------------- |
| A narrow window has the bottom bar | At 390 px, the four tabs sit along the bottom edge                    |
| A wide window has the side rail    | At 1280 px, the four tabs sit along the left edge under "Studienbuch" |
| Only one of them shows             | After the resize, no tab bar remains along the bottom edge            |
| Resizing doesn't navigate          | The Übersicht stays open and "Übersicht" stays selected               |

## State

Initial state: A demo student (Lena) signed in on the Übersicht in a 390 px wide window
Final state: The same student on the Übersicht in a 1280 px wide window
Side effects: Window size only

## Sources

- `apps/app/src/ui/navigation/BarTabs.tsx` and `useArrangement.ts`
- `packages/ui/src/Tokens.ts` (`layout.wideBreakpoint`, `layout.sidebarBreakpoint`)
- `flutter:Stubu-legacy-flutter/apps/flutter/lib/root_page.dart:67`, which switched to a rail on
  wide Android and iOS windows
