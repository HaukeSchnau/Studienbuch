# The new Halbjahr goes on with the same courses

Status: accepted
Platforms: Android, iOS, Web
Confidence: established

## Rule

At the change of Halbjahr within a school year, a student's plan goes on with their last courses, and
nothing stands in front of the app. Once the plan of the new Halbjahr's first two school weeks is
there, a slip on the Übersicht asks "Neues Halbjahr, gleiche Kurse?". "Stimmt so" answers it, and
"Ändern" opens the new Halbjahr's courses. A course that doesn't go on is named instead: it is gone,
has become another course, or has split into groups to choose from. While one is missing, no gap
of a day is called free, and no day. The same holds before the slip can name it, while a course has no
lesson in the new Halbjahr and the plan is still too short to say why. Where three or more are missing,
none goes on, or a compulsory group is new, the course step asks from the Halbjahr's first day.

Something for the whole Jahrgang, such as project days, reaches a student only with an answer. Until then
the slip and the line under the Halbjahr's days say that it is missing, and both lead to the courses.

Without an answer, and while every course goes on, the app saves them, two school weeks after the
Halbjahr began and after the student first saw the slip on that device. If the slip named a course in
between, the two weeks start again. Until the Halbjahr begins, Profil's "Kurse im neuen Halbjahr"
changes an answer. Where the school replaces a confirmed course in the Halbjahr's first weeks, the slip
comes back and names it. Lessons that end weeks later, as before the Abitur, bring no question. A
new school year never takes over courses.

## Example

Given a student whose Mathematik splits into two groups on 1 February and who opens the app on 3 February
When they tap one group on the slip
Then the slip is gone, and once the device was online, the group's lessons stand in the plan
And on their second device the slip is gone too

A group tapped offline counts at once. Until the device was online, the day names the subject whose
lessons are still missing, and calls no gap free.

## Evidence contract

| Outcome                                   | Executable evidence                                           |
| ----------------------------------------- | ------------------------------------------------------------- |
| What is asked, by the student's lessons   | `TermChange.test.ts`                                          |
| What the slip says and each answer saves  | `TermChangeSlip.test.ts`                                      |
| The step asks only where too much changed | `Onboarding.test.ts`, "asks about a new Halbjahr on the slip" |
| The app saves only right after a pull     | `TermChangeState.browser.test.ts`                             |
| A late save leaves an answer as it is     | `Sync.test.ts`, `Enrollment.test.ts`, `CourseHistory.test.ts` |
| The days say what only an answer brings   | `CourseNotes.test.ts`, `TimetableState.browser.test.ts`       |
