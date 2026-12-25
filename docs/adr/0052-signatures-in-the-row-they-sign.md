# Signatures live in the row they sign

Status: accepted 2026-12-24 (Hauke)

A signature is a line a parent or teacher draws on the student's device, and the day they drew it. It lives in the row it signs, `Absence` first and `Grade` next, as SVG path data on a fixed 1000 by 350 box. The signature is sealed, pushed, refused and deleted with its row, so it needs no storage, no upload and no server change.

An absence takes one signature of the parent and one of the teacher of each course it missed, as the paper Studienbuch and the old app do. The teachers' are a record by course beside `courses`, as `ExamSubjects` keeps its results, so `absence.record` still takes the lessons alone. `Tx.patch` keeps a field it doesn't know only at the row's top level and rewrites every one it does. So a later field inside `courses` or inside a signature would be lost once an older app signs the absence, and belongs at the top level.

Below the school's limit (`School.courseTeachersSignFrom`, 11 at IGS Lilienthal) the class teacher signs once for the whole absence, in a field of their own. The Jahrgang is that of the absence's own Halbjahr, and when the device doesn't know it, each course's teacher is asked, because that never says "Entschuldigt" too early. A signature counts for what it was drawn for, whatever the rule says now: the class teacher's for every course, a course teacher's for theirs. So a corrected Jahrgang changes who is asked next and opens nothing again. The class teacher has commands of their own (`absence.classTeacherSign`), because a released mutator's arguments never change and the engine has no upgrade chains yet.

The order of the signers lives in the data. A teacher signs after the parent, and their signature names the parent's (`follows`). `Absence.signers` counts it only while that parent's signature is still there, unless the student is of age. The mutators check no order, so two devices that sign at once end alike, whichever command arrives first, and no replay refuses a signature somebody drew. `absence.sign` leaves a signature that stands, and `absence.unsign` names the one it removes, so what a device did offline never takes away a signature given meanwhile.

A sealed row holds 32 KiB, and an absence can miss 14 courses. So each signature gets an equal share of what the lessons leave, with one share kept free for a class teacher, at most 6,144 characters (`Absence.strokesRoom`), and `Signature.fromPoints` simplifies the line until it fits. Everyone's signature fits, whoever signs first. A name takes 1,100 to 2,600 characters, and a whole term missed in 14 courses still leaves 720 each.

A drawing proves nothing about who drew it. So the row keeps no time of day, speed, pressure or name, which the legal thread made the condition for the notice's paragraph on signatures (D139), and no text in the app says that a signature was checked.

Rejected: signatures as encrypted blobs beside the row, as photos will be. A drawing takes about 2 KB, and a blob would add a bucket, an upload and a state where the row arrives before its signature. A row per signature, because deleting an absence on one device would leave a signature that another device added meanwhile without its absence, and nothing would show or remove it.
