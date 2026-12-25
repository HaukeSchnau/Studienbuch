import { Absence, type CivilTime, Course, DateText, type Signature } from "@stu/core";
import { AbsenceText } from "@stu/domain-ui/absence/AbsenceText";
import type { ReplacedVersion } from "@stu/domain-ui/replaced/ReplacedCard";
import { ReplacedText } from "@stu/domain-ui/replaced/ReplacedText";
import { SignatureText } from "@stu/domain-ui/signature/SignatureText";

import { Versions } from "../replaced/Versions.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import type { AbsencesState } from "./AbsencesState.ts";

// An absence's signature or reason that this device replaced, left out or deleted before anyone here
// saw it, for its card.

export * as AbsenceReplaced from "./AbsenceReplaced.ts";

type Version = Pick<Versions.Version<Absence.Row>, "key" | "row">;

/** Who drew the signature at `part`, or none for another field. */
const signerAt = ([field, key]: Version["key"]["part"]): Absence.Signer | undefined => {
  if (field === "parentSignature") return Absence.Parent.make({});

  if (field === "classTeacherSignature") return Absence.ClassTeacher.make({});

  return field === "teacherSignatures" && key !== undefined
    ? Absence.Teacher.make({ courseId: Course.Id.make(key) })
    : undefined;
};

const drawnBy = (row: Absence.Row, signer: Absence.Signer) =>
  signer._tag === "Parent"
    ? row.parentSignature
    : signer._tag === "ClassTeacher"
      ? row.classTeacherSignature
      : row.teacherSignatures?.[signer.courseId];

/** Who signed the version and who still has to, as the absence's own page would list them. */
const signing = ({ key, row }: Version, source: AbsenceBook.Source) =>
  AbsenceBook.line({ ...row, id: key.id, waiting: false }, source).signers;

/** The row's signatures by who drew them, such as "Unterschrift der Eltern vom 16. Dezember 2026". */
const signatures = (row: Absence.Row, names: Pick<AbsenceBook.Source, "courses" | "codes">) =>
  [
    Absence.Parent.make({}),
    Absence.ClassTeacher.make({}),
    ...row.courses.map(({ courseId }) => Absence.Teacher.make({ courseId })),
  ].flatMap((signer) => {
    const drawn = drawnBy(row, signer);
    const whose = AbsenceBook.whose(signer, row.courses, names);

    return drawn === undefined
      ? []
      : [
          {
            name: `${SignatureText.of(whose)} vom ${DateText.formal(drawn.signedOn)}`,
            strokes: drawn.strokes,
          },
        ];
  });

/**
 * What taking the signature brings, or why it can't be taken yet: the teachers sign under the
 * parents' (`Absence.signers`), so theirs follows it, unless the student is of age.
 */
const consequence = (
  signer: Absence.Signer,
  drawn: Signature.Drawn,
  absence: AbsenceBook.Stored,
  source: AbsenceBook.Source,
): Pick<ReplacedVersion, "hint" | "take"> => {
  const { take } = ReplacedText.choices.signature;

  if (source.ofAge) return { take };

  if (signer._tag !== "Parent") {
    return drawn.follows !== undefined && drawn.follows === absence.parentSignature?.id
      ? { take }
      : { hint: `${SignatureText.order(signer._tag === "ClassTeacher")}.` };
  }

  const again = AbsenceBook.line(absence, source).signers.filter(
    (each) =>
      each.signer._tag !== "Parent" && each.status === "Signed" && each.drawn?.follows !== drawn.id,
  );

  return { take, hint: ReplacedText.signAgain(again.map((each) => each.whose)) };
};

/**
 * What bringing a deleted absence back brings with it: a teacher's signature under an older one of
 * the parents doesn't count. It can't come back while another absence holds one of its lessons,
 * which would then count twice, as `Absence.enter` says.
 */
const comeback = (
  { key, row }: Version,
  source: AbsenceBook.Source,
): Pick<ReplacedVersion, "hint" | "take" | "leave"> => {
  const { take, leave } = ReplacedText.choices.deleted;

  const missed = row.courses.flatMap(({ courseId, lessons }) =>
    lessons.map((day) => ({ courseId, day })),
  );

  const free = missed.filter(({ courseId, day }) => !Absence.holds(source.absences, courseId, day));

  if (free.length < missed.length) {
    return { leave, hint: ReplacedText.heldElsewhere(free.length === 0) };
  }

  const again = signing({ key, row }, source).filter(({ status }) => status === "Again");

  return { take, leave, hint: ReplacedText.signAgain(again.map(({ whose }) => whose)) };
};

/** The reason, if the student gave one. */
const reasonIn = (row: Absence.Row): ReadonlyArray<string> => {
  const stated = Absence.statedReason(row);

  return stated === undefined ? [] : [stated];
};

export const card = (
  { key, row }: Version,
  source: AbsenceBook.Source,
  today: CivilTime.PlainDate,
): ReplacedVersion => {
  const absence = source.absences.find((each) => each.id === key.id);
  const signer = signerAt(key.part);
  const drawn = signer === undefined ? undefined : drawnBy(row, signer);
  const when = `Fehlzeit ${AbsenceText.days((absence ?? row).days, today)}`;

  if (absence === undefined || key.part.length === 0) {
    return {
      about: `${absence === undefined ? "Gelöscht" : "Geändert"}: ${when}`,
      sentence: ReplacedText.changed("absence"),
      texts: reasonIn(row),
      signers: ReplacedText.signatures(
        signing({ key, row }, source)
          .filter(({ status }) => status === "Signed")
          .map(({ whose }) => whose),
      ),
      signatures: signatures(row, source),
      ...(absence === undefined ? comeback({ key, row }, source) : ReplacedText.choices.back),
    };
  }

  if (signer === undefined || drawn === undefined) {
    return {
      about: `${AbsenceText.reason}: ${when}`,
      sentence: ReplacedText.text,
      texts: reasonIn(row),
      ...ReplacedText.choices.text,
    };
  }

  const whose = AbsenceBook.whose(signer, absence.courses, source);

  return {
    about: `${SignatureText.of(whose)}: ${when}`,
    sentence: ReplacedText.signed(whose),
    texts: [],
    drawing: { strokes: drawn.strokes, day: DateText.short(drawn.signedOn, today) },
    leave: ReplacedText.choices.signature.leave,
    ...consequence(signer, drawn, absence, source),
  };
};

/** Every replaced version of the notebook's absences, with its card. */
export const all = (
  reading: AbsencesState.Reading,
  today: CivilTime.PlainDate,
): ReadonlyArray<Versions.Shown> =>
  Versions.cards(reading.replaced, (version) => card(version, reading, today));
