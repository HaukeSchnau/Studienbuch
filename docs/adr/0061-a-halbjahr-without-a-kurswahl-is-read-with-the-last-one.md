# A Halbjahr without a Kurswahl is read with the last one

Status: accepted 2026-12-25.

From early January the import brings February's lessons, and the phone holds them, because a course keeps its id for the school year unless its classes or groups change, and the first Halbjahr's Kurswahl lets the device read its Course space. The app dropped them: a lesson counts only when its own Halbjahr has a Kurswahl, and nobody can choose before 1 February. The last weekend in January said nothing stood in the plan for Monday, and February looked like weeks without school.

So a Halbjahr without a Kurswahl is read with the last one of its school year, as the new Halbjahr offers it (`Enrollment.carried`): courses it no longer offers go, and required ones of the class join. A line under such a day or week says that these are still last Halbjahr's courses. The student's own Kurswahl replaces the reading the moment it exists.

**Nothing is written.** A row the server or the app wrote would claim a choice the student never made, and would have to be told apart from a real one in every reader and in older apps. An older app still asks on 1 February, and its answer is an ordinary row.

**A school year never carries into the next.** Old choices are deleted then and the student may have left, so a choice the device still holds from last year counts for nothing in the new one.

What it relies on:

- A Kurswahl keeps its Course spaces until its school year ends (`Enrollment.courseMembership`). If past choices ever stop granting them earlier, February's lessons leave the device in January and this reading shows an empty plan.
- The school's offerings for the new Halbjahr are on the device. Until they are, or when they hold none of the last courses, the Halbjahr reads as having no courses, without the line.

What it costs: a course with a new id in February, such as one that splits into groups, is missing until the student chooses it, because its Course space isn't readable before. The timetable is the first reader. Noten, Fehlzeiten, Hausaufgaben and the export still need a row of the Halbjahr, and will take theirs from the same function.

Rejected: the server writes the row at the change of Halbjahr. It would also bring courses with a new id before the student answers, offline too, and an unanswered student's class events. For that it would need marked rows in every reader, and older apps would never ask.
