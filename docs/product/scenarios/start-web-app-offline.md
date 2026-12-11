# Start the web app offline

Status: accepted
Platforms: Web
Confidence: established

## Rule

Once a browser has opened the web app online, it opens again without network, from `/app`,
`/app/`, a deep link or a new `?device=`, and shows the data it keeps locally. A tab still running
the release before a deploy keeps loading the rest of that release. A tab that opened the app
online opens every screen after the network goes, even in a browser without a service worker, such
as a private window in Firefox or a school browser that blocks it.

## Example

Given a browser opened `/app/` online and its device stored data
When the network is gone and the browser starts again at `/app`
Then the app shows the same data and says the server can't be reached
And `/app/<a deep link>` and `/app/?device=<a name it never used>` open as well, the latter empty

Given the browser lost the network while it kept the release on its first start
When it opens `/app/` online again and later starts without network
Then the app opens

Given a tab runs release A and the server deploys release B
When that tab moves to a screen it hasn't loaded yet
Then the screen loads from release A, and the next start shows release B

Given a browser without a service worker opened `/app/` online and signed in
When the network is gone and the student moves to a screen the tab hasn't shown yet
Then that screen opens

## Evidence contract

| Outcome                               | Executable evidence                                                                       |
| ------------------------------------- | ----------------------------------------------------------------------------------------- |
| `/app` reaches the app                | `/app` answers 308 to `/app/`, which the service worker controls                          |
| Offline start keeps the data          | After a new browser process starts offline at `/app/`, the stored data is on screen       |
| Offline deep link                     | `/app/<route>` opens that screen offline                                                  |
| Offline new device                    | `/app/?device=<new>` opens offline with an empty device, and the earlier device is intact |
| Offline start after a failed install  | After a first install lost one file and one more online start, the app opens offline      |
| Older tab across a deploy             | After a deploy, the old tab opens a route it hadn't loaded, with no failed chunk request  |
| Online starts get the current release | With the network up, a start after a deploy runs release B                                |
| Screens without a service worker      | With service workers blocked, a tab gone offline opens each tab and Diagnose              |

## State

Initial state: A browser profile that opened `/app/` online once, with data on its device
Final state: The same data, now shown offline, and release B after the next online start
Side effects: Two releases deployed in one run for the deploy case; offline through the browser context

## Sources

- `apps/app/public/sw.js`
- `apps/server/src/routes/WebBuilds.ts`
- `roadmap/design/spikes/app-platform.md` (M1-WP-10)
