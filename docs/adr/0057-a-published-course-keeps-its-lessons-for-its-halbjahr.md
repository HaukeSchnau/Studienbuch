# A published course keeps its lessons for its Halbjahr

Status: accepted 2026-12-25

WebUntis has no course ids. The import names a course by subject, classes and, once two groups meet at the same time, by teacher. Each night it decided this anew from four weeks of plan, so one odd slot or a new teacher gave the lessons to another course. Students chose the old one, and its lessons were gone from their plan without a word.

The import now remembers per Halbjahr which course each teacher group's lessons go to, in its checkpoint (`CourseFiling`):

- A group that takes over from another keeps the course. The entry's number in WebUntis shows whose lessons it took, else the slot does. If it could follow several groups, each of their courses shows it.
- Two groups that meet at once in two different weeks each get a course. The old course goes on with the lessons of both, because students in it chose it and nobody can tell which group they are in: accounts aren't linked to WebUntis students. One week is an odd slot, and three would miss courses that meet only in A or B weeks.
- Halbjahre are judged apart, since students choose again for each.
- A daytime run files as a night would, so that both show the same plan, and keeps nothing of it. Only a night creates the courses students choose. An event or an outing appears with the run that first reads it, once a night has offered that Halbjahr's courses: a Kurswahl keeps only what is offered, so an event alone would take every course from it.

A plan with a lesson too many was preferred over an empty one. The price is that a split course shows two teachers and two rooms until the student chooses again, and that the import's own measures count it as merged. We rejected moving students by the students' own timetables, which the night reads only after its publish, so that a failure there can't stop the plan.

A lesson can still go when a new plan numbers everything anew. Then only the slot tells whose lesson it was, and that isn't enough where its group has no place of its own yet, as after a run by day or a single substitution. We left that, because every way we found to keep such a lesson gave students lessons of another course in ordinary plans, such as when two courses swap their times. The random check of the filing meets such a plan about once in a hundred thousand.

A course whose group ends, or joins a group that has a course already, still runs out of lessons. `import status` counts the chosen courses without a lesson ahead.
