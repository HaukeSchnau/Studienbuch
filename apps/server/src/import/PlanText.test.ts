import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { NamedSchoolTesting } from "./corpus/NamedSchoolTesting.ts";
import { TinySchool } from "./evaluation/TinySchool.ts";
import { ExamWord } from "./ExamWord.ts";
import { ImportTesting } from "./ImportTesting.ts";
import { PlanText } from "./PlanText.ts";
import { Projection } from "./Projection.ts";
import { SourceStore } from "./source/SourceStore.ts";

const position = (type: string, shortName: string) => ({
  current: {
    type,
    status: "REGULAR",
    shortName,
    longName: shortName,
    displayName: shortName,
    displayNameLabel: null,
  },
  removed: null,
});

/** A lesson of teacher `LC` as WebUntis sends it. */
const lesson = {
  ids: [1],
  duration: { start: "2026-11-02T08:00", end: "2026-11-02T09:30" },
  type: "NORMAL_TEACHING_PERIOD",
  status: "CHANGED",
  layoutStartPosition: 0,
  layoutWidth: 1000,
  layoutGroup: 0,
  color: "#ffffff",
  notesAll: null,
  icons: [],
  position1: [position("TEACHER", "LC")],
  position2: null,
  position3: null,
  position4: null,
  texts: [],
  lessonText: null,
  lessonInfo: null,
  substitutionText: "Wiebke holt den Beamer",
};

describe("PlanText.kept", () => {
  const exam = { ...lesson, type: "EXAM", substitutionText: "" };

  it.each([
    { name: "a stock phrase in our spelling", text: " entfall", kept: "Entfall" },
    {
      name: "that the substitution text has words",
      text: lesson.substitutionText,
      kept: PlanText.substitution,
    },
    { name: "that another text has others", text: "Bücher für Wiebke", kept: PlanText.other },
    { name: "nothing of a sign", text: " - ", kept: "" },
    {
      name: "a stock phrase that is a teacher's short name too",
      entry: { ...lesson, position1: [position("TEACHER", "EVA")] },
      text: "EVA",
      kept: "EVA",
    },
    {
      name: "that another text has words whatever the teachers are called",
      entry: { ...lesson, position1: [position("TEACHER", "NOTIZ"), position("TEACHER", "TEXT")] },
      text: "Bücher",
      kept: PlanText.other,
    },
    { name: "nothing of the lesson's own teacher", text: "LC", kept: "" },
    {
      name: "an exam's word",
      entry: exam,
      text: "Klausur Stochastik",
      kept: `${PlanText.other}: Klausur`,
    },
    {
      name: "a resit's word",
      entry: exam,
      text: "Nachschreiben: Wiebke",
      kept: `${PlanText.other}: ${ExamWord.resit}`,
    },
    {
      name: "an exam's word in a substitution text, which is no stock phrase",
      entry: { ...exam, substitutionText: "Klausur bei Wiebke" },
      text: "Klausur bei Wiebke",
      kept: `${PlanText.substitution}: Klausur`,
    },
    {
      name: "that an exam has other words",
      entry: exam,
      text: "Wiebke in R3",
      kept: PlanText.other,
    },
    { name: "no exam's word beside a lesson", text: "Klausur Stochastik", kept: PlanText.other },
    { name: "nothing outside a lesson", entry: { examId: 1 }, text: "Stochastik", kept: "" },
  ])("keeps $name", ({ entry = lesson, text, kept }) => {
    const keep = PlanText.kept(TinySchool.profile);

    // What it kept says the same when it is stored again, as an export's reader would.
    expect([keep(text, [{ text }, entry]), keep(kept, [{ text: kept }, entry])]).toEqual([
      kept,
      kept.replace(PlanText.substitution, PlanText.other),
    ]);
  });
});

describe("a school's plan with a student's name in every text", () => {
  const { list, object, planted } = NamedSchoolTesting;
  const substitutions = ["Wiebke holt den Beamer", "Entfall", "", "SCO", " - ", "vertretung"];
  const notes = ["Grüße an Haselbusch", "Wiebke holt den Beamer", "Entfall", null];

  // Every lesson of the class views is a changed one, so that each text could show.
  const named = [...NamedSchoolTesting.corpus.reads.keys()]
    .filter((path) => path.includes("/entries/CLASS/"))
    .reduce(
      (corpus, path) =>
        planted(corpus, path, (body) => {
          let nth = 0;

          for (const day of list(body.days)) {
            for (const each of list(object(day).gridEntries)) {
              Object.assign(object(each), {
                status: nth % 5 === 0 ? "CANCELLED" : "CHANGED",
                substitutionText: substitutions[nth % substitutions.length],
                notesAll: notes[nth % notes.length],
              });
              nth += 1;
            }
          }
        }),
      NamedSchoolTesting.corpus,
    );

  /** Each read as the store keeps it, over its whole range. */
  const stored = {
    ...named,
    reads: new Map(
      [...named.reads].map(([path, { versions }]) => [
        path,
        {
          versions: versions.flatMap(({ observedAt, start, end, body }) => {
            const range = start === undefined || end === undefined ? undefined : { start, end };

            const kept = SourceStore.sanitize(
              range === undefined ? { path, body } : { path, range, body },
              TinySchool.profile,
            );

            return Result.isFailure(kept)
              ? assert.fail(`${path} isn't storable`)
              : [
                  ...(SourceStore.recordingOf(
                    kept.success.versions.map((version) => ({ ...version, observedAt })),
                  ).get(path)?.versions ?? []),
                ];
          }),
        },
      ]),
    ),
  };

  it("stands in the store without a student's name", () => {
    const names = NamedSchoolTesting.studentNames.filter((name) =>
      [...stored.reads.values()].some(({ versions }) =>
        versions.some(({ body }) => NamedSchoolTesting.appearances(body, name).length > 0),
      ),
    );

    expect(names).toEqual([]);
  });

  it.effect("imports from the store as from WebUntis's own answer", () =>
    Effect.gen(function* () {
      const raw = yield* ImportTesting.naive(named);
      const kept = yield* ImportTesting.naive(stored);

      const marked = raw.result.lessons.filter(({ hasOtherText }) => hasOtherText === true).length;

      assert.isAbove(marked, 0);
      assert.isBelow(marked, raw.result.lessons.length);

      // The checkpoint drops a text that is no stock phrase, whichever words it has here.
      const shown = ({ result }: typeof raw) => ({
        ...result,
        lessons: result.lessons.map((lesson) =>
          Projection.withStockPhrase(TinySchool.profile, lesson),
        ),
      });

      assert.deepStrictEqual(shown(kept), shown(raw));
    }),
  );
});
