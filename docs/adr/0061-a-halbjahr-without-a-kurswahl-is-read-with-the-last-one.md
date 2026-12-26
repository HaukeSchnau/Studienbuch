# A Halbjahr without a Kurswahl is read with the last one

Status: accepted 2026-12-25.

From early January the import brings February's lessons, and the phone holds them, because a course keeps its id for the school year unless its classes or groups change, and the first Halbjahr's Kurswahl lets the device read its Course space. The app dropped them: a lesson counts only when its own Halbjahr has a Kurswahl, and nobody can choose before 1 February. The last weekend in January said nothing stood in the plan for Monday, and February looked like weeks without school.

So a Halbjahr without a Kurswahl is read with the last one of its school year, as the new Halbjahr offers it (`Enrollment.carried`): courses it no longer offers go, and required ones of the class join. A line under such a day or week says that these are still last Halbjahr's courses. The student's own Kurswahl replaces the reading the moment it exists.

**Nothing is written.** A row the server or the app wrote would claim a choice the student never made, and would have to be told apart from a real one in every reader and in older apps. An older app still asks on 1 February, and its answer is an ordinary row.

**A school year never carries into the next.** Old choices are deleted then and the student may have left, so a choice the device still holds from last year counts for nothing in the new one.

What it relies on:

- A Kurswahl keeps its Course spaces until its school year ends (`Enrollment.courseMembership`). If past choices ever stop granting them earlier, February's lessons leave the device in January and this reading shows an empty plan.
- The school's offerings for the new Halbjahr are on the device. Until they are, or when they hold none of the last courses, the Halbjahr reads as having no courses, without the line.

What it costs: a course with a new id in February, such as one that splits into groups, is missing until the student chooses it, because its Course space isn't readable before.

A subject of the last choice without a course in the new Halbjahr is undecided until the answer, not dropped (`TermBook.undecided`). Otherwise the Abitur would call a Prüfungsfach missing on 1 February because its course split.

Every reader takes these rows, so a grade, a Fehltag or a homework can be entered before the student answers. The timetable shows them from January on. Noten, Fehlzeiten and the export take them from the Halbjahr's first day (`CourseHistory.takenBy`), because before it they would list an empty Halbjahr.

An entry made before the answer stays when the answer drops its course: Noten and Fehlzeiten take a course of the last Kurswahl while the Halbjahr still offers it (`CourseHistory.notTaken`). Otherwise an entry that waits offline would be refused as soon as another device's answer arrives. A grade says itself on which scale it was typed (`grade.enter`), as an answer that corrects the Jahrgang would read 2 points as the mark 2. One from an older app takes the scale of the choice that holds its course (`CourseHistory.admitting`). On another scale than the Halbjahr's it stays, marked, and doesn't count. So one lesson can count twice: noted offline under the old group on one device, and under the new group on the one that answered. The student sees both entries and deletes one.

The year's end deletes the Kurswahlen. Noten, Fehlzeiten and the export then carry from the notebook's copy of the last one (`CourseHistory.taken`), but only into a Halbjahr with something filed in it. Without that, the grades of a Halbjahr nobody answered for would leave the Schnitt and the Abitur. An empty one stays "Kurse eintragen", as it may be from before the student used the app. When the student corrects the earlier Halbjahr in Noten, the app first notes the later one as it was read (`OnboardingState.note`). Its grades would otherwise leave the Schnitt with a course taken out of the winter.

What a rollback costs: an app from before this decision refuses an entry that still waits in an unanswered Halbjahr, because the choice doesn't hold its course. The refusal shows with its reason and keeps what was typed. Closing that needs a new command, which isn't worth it for a build nobody plans to go back to.

Rejected: the server writes the row at the change of Halbjahr. It would also bring courses with a new id before the student answers, offline too, and an unanswered student's class events. For that it would need marked rows in every reader, and older apps would never ask.
