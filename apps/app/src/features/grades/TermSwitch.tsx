import { CivilTime, type Term } from "@stu/core";
import type { Tx } from "@stu/sync";
import { PillChoice } from "@stu/ui/PillChoice";
import { Segments } from "@stu/ui/Segments";
import { useLargeFont, useLargeText } from "@stu/ui/useLargeText";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import type { Gradebook } from "./Gradebook.ts";

/** A Halbjahr to show: one with courses, or an ended one whose courses are missing. */
export type Choice = Pick<Gradebook.Missing, "id" | "name" | "dates" | "gradeLevel"> & {
  readonly missing: boolean;
};

export interface TermSwitchProps {
  /** In order of time. */
  readonly choices: ReadonlyArray<Choice>;
  /** The school's terms, which say whether one is its year's first or second. */
  readonly terms: ReadonlyArray<Tx.Entry<Term.Row>>;
  readonly shown: string | undefined;
  readonly onChange: (id: string) => void;
}

/** More parts than this leave no room for "12.1": on a usual phone, and on the narrowest. */
const most = { usual: 6, narrowest: 4 };

/**
 * The Halbjahre as one switch, "12.1" for Jahrgang 12's first. Large text, more Halbjahre than fit
 * and a Jahrgang taken twice get the pills with the whole names instead.
 */
export function TermSwitch({ choices, terms, shown, onChange }: TermSwitchProps) {
  const haptic = useHaptics();
  const large = useLargeFont();
  const room = useLargeText() ? most.narrowest : most.usual;
  const short = choices.map((each) => shortName(each, terms));

  const change = (id: string) => {
    haptic("tick");
    onChange(id);
  };

  return large || choices.length > room || Arr.dedupe(short).length < short.length ? (
    <PillChoice
      label="Halbjahr"
      options={choices.map(({ id, name, missing }) => ({
        value: id,
        label: name,
        outlined: missing,
      }))}
      value={Option.fromNullishOr(shown)}
      onChange={change}
    />
  ) : (
    <Segments
      label="Halbjahr"
      options={choices.map(({ id, name, missing }, index) => ({
        value: id,
        label: short[index] ?? name,
        detail: name,
        outlined: missing,
      }))}
      value={Option.fromNullishOr(shown)}
      onChange={change}
    />
  );
}

/** "12.1": the Jahrgang and which term of its school year it is. */
const shortName = (choice: Choice, terms: ReadonlyArray<Tx.Entry<Term.Row>>) => {
  const year = terms.find(({ id }) => id === choice.id)?.row.schoolYearId;

  const before = terms.filter(
    ({ row }) =>
      row.schoolYearId === year && CivilTime.order(row.dates.start, choice.dates.start) < 0,
  );

  return `${String(choice.gradeLevel)}.${String(before.length + 1)}`;
};
