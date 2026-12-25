# Crash reports hold no text and name no account

Status: accepted 2026-12-24.

When the app breaks on a student's phone, we have to learn it the same day, and most students are minors whose entries we promise not to read. An error's message can quote a decrypted row: a schema's refusal quotes the value, SQLite the statement, a render error a prop. So a report holds the error's class, positions in our own bundle, the route's file names, the release, the system's major version, a count and an hour, each from a list or a pattern (`packages/api/src/Crash.ts`). Nothing is a text field that something cleans afterwards. What code can compute at run time stays out, since it can compute it from a row: the name set on an error, its code, and the names of the functions on the stack, which JavaScript takes from a computed key. The class comes from the code that defines it, and a file only from the scripts the page loaded.

A report goes to our own server over the anonymous RPC, without a token, the page's address or a trace id, and names no account, device or installation. The server writes it as a span and keeps it for 7 days with its other traces. The app sends 10 to 60 seconds after a launch or a return of the network, at most once an hour, so a report doesn't arrive among the signed-in calls that would point at its account.

Reports are on by default, with a switch and everything that waits shown under Profil → Diagnose. Asking first would lose most of them, and the school's contract covers fixing its app. A browser keeps the queue in `localStorage` only while an account is signed in that isn't a public computer's, and in memory before that. What a browser's session caught is deleted when it ends, so the next student on that computer doesn't find it in Diagnose.

What it costs. A position says nothing until someone builds the JavaScript of that revision again and looks it up (`docs/operations/crash-reports.md`), which takes a few minutes per crash, and without messages some errors stay harder to understand. An app that dies within seconds of every launch never gets to send; its reports go out once an update lets it live for a minute. In a browser they are lost with the session. Crashes in native code aren't caught yet.

Rejected: Sentry and the like, hosted or our own. Their clients collect messages, breadcrumbs and device ids by default, and each new version would have to be checked for what it added.
