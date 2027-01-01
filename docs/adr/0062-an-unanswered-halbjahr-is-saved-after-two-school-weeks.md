# An unanswered Halbjahr is saved after two school weeks

Status: accepted 2026-12-25 (Hauke).

A Halbjahr without a Kurswahl is read with the last one ([ADR 0061](0061-a-halbjahr-without-a-kurswahl-is-read-with-the-last-one.md)), so the course step no longer has to stand in front of the app on 1 February. A slip on the Übersicht asks instead, and most students can ignore it. But a question nobody has to answer needs an end: until the notebook holds a Kurswahl, a class's project days never reach the student, because the server grants a course's lessons by it.

**What the app asks** (`TermChange.on`, for each student by their own lessons), once the plan reaches ten school days into the Halbjahr, an A and a B week:

- **Every course goes on:** the slip asks whether the courses are the same.
- **One or two don't:** the slip names them. No gap is called a free period meanwhile, and no day free or over, as the missing lesson may be there.
- **More don't, none goes on, or a compulsory group is new:** the course step asks, not before the Halbjahr begins, and starts from what is left.

A compulsory group is new when none of its courses is of a subject the student had, such as Kunst or Musik from February on. The slip can't offer it, and an answer on the slip, or the app's own save, would pass it by.

**When a course doesn't go on.** It stopped early in the Halbjahr, and the plan holds no lesson of it for weeks after. Both are needed. Jahrgang 13's lessons end before Easter, and a slip that called those courses missing would take their grades out of the Schnitt with one tap. How early and how long depends on what the student can choose instead:

- **A new course of its subject,** one only the new Halbjahr offers: it stopped in the first fifteen school days, and ten follow without a lesson.
- **Nothing new:** it stopped in the first ten, and twenty follow. A course of every other week that loses one lesson to a whole-school day meets again after nineteen, and a Praktikum of three weeks leaves no more between two lessons of a weekly course. Both together, a course of every other week during such a Praktikum, take longer than the 27 days the import reads ahead, so the slip calls that course missing until its next lesson is in the plan. A subject may still have another course, which the winter had too, as when two courses are merged. The slip then names the lost one, and the student takes the other in the course step.

A lesson in the past is no sign that a course goes on, because it stays on the device for 28 days after the school changed its plan.

**What the plan can't tell, the app doesn't ask.** A course it knows to be missing is named even while another is still open. "Gleiche Kurse?" needs a sign from every course. Where a course has no lesson in the new Halbjahr yet and the plan is too short to say why, the day already calls no gap free and nothing over, though the slip doesn't name it. From the middle of March, four weeks after the window closed, a course without a lesson on the device may as well have ended later. The slip then stops naming it, unless the student hasn't answered and a new course stands for it or the school took it off the offer. A student in Jahrgang 13 who hasn't answered by April may therefore still be asked about a course that only ended, where the school also offers a new one of its subject.

**An answer doesn't end the question for good.** Schools copy the old plan into February and replace it later, and the import never takes an offering back, so a confirmed course can lose its lessons to another one. The slip then names it by the same rule until the middle or the end of March, however many they are: the step would offer the dead courses once more. A confirmed course without any other of its subject is never named, as there is nothing to choose and the student may keep it for its grades. That holds too for one that a student confirmed along with another question in January, before the plan could tell that it ended. A split in the middle of a Halbjahr is a question of its own, for later.

**What the app saves by itself** (`TermChangeState.write`):

- After two school weeks without an answer, and while every course goes on, it sends them as `enrollment.carry`. The two weeks also run from the day this device first showed the slip that says so (`TermChange.savesOn`), and anew if the slip named a course in between (`Onboarding.noted`). A phone opened again on 22 February would otherwise save before the student could read it.
- Once a Halbjahr is over and still has no answer, it notes the courses in the notebook's encrypted history (`courseHistory.note`), as if the student had entered them. Its grades would leave the Schnitt otherwise. The student corrects them in Noten like any past Halbjahr's.

**Never across a school year.** The student may have left, and the choice can show a religion.

**The note keeps every course the new Halbjahr offers.** By its end no lesson tells a course that ended from one that went on. One too many has no grade, while one too few would take its grades out of the Schnitt. A course the new Halbjahr never offered, as after a split in January, isn't in the note. Its subject counts as not taken in that Halbjahr until the student adds it in Noten.

**Who ignores a named course stays without a Kurswahl.** The app never saves while something is missing, and from the middle of March it may stop asking. Such a student gets no project days until they answer. The line under the Halbjahr's days says that something for their Jahrgang is missing, and opens the courses. Saving the rest by itself would take the missing course out, and its grades out of the Schnitt.

**Neither command ever replaces what stands there.** A command waits in the outbox until the device is connected, so a save queued on 22 February can reach the server on the 24th, after the student chose something else on another device. `enrollment.carry` and `courseHistory.note` therefore write only while the term has no choice, no entry and none the student took back in Noten. The server and every replay decide it anew, so the late device shows the answer after its next pull. If the server refuses such a save, no screen says so, because the student did nothing. The device keeps the refusal and doesn't send the same again, only what a later pull makes of it.

Rejected: asking until the student answers. The project days would stay away without a word, and the question would become wallpaper.
