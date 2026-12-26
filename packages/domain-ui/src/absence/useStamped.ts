import { DateText } from "@stu/core";
import { useEffect, useState } from "react";

import type { Board, Done } from "./AbsenceBoard.tsx";
import type { MissedExam } from "./MissedExamSheet.tsx";

/** One exam's name in lists, as an absence can note several. */
export const examKey = ({ absence, courseId, date }: MissedExam) =>
  `${absence} ${courseId} ${DateText.numeric(date)}`;

const doneKey = (done: Done) => (done.kind === "exam" ? examKey(done.exam) : done.slip.id);

/** The papers in the order they lay in, then those that joined. */
const inPlace = <A>(
  papers: ReadonlyArray<A>,
  lay: ReadonlyArray<A>,
  key: (paper: A) => string,
): ReadonlyArray<A> => {
  const order = lay.map(key);
  const known = papers.filter((paper) => order.includes(key(paper)));

  return [
    ...known.sort((a, b) => order.indexOf(key(a)) - order.indexOf(key(b))),
    ...papers.filter((paper) => !order.includes(key(paper))),
  ];
};

/**
 * The board with the papers of `desk` that are done by now still lying there: with their stamp
 * (`settled`, `excused`), or as they lay before it.
 */
export const onDesk = (board: Board, desk: Board, stamped: boolean): Board => {
  const exams = desk.exams.flatMap((lay) =>
    board.done.flatMap((done) =>
      done.kind === "exam" && examKey(done.exam) === examKey(lay)
        ? [stamped ? done.exam : lay]
        : [],
    ),
  );

  const slips = desk.unsigned.flatMap((lay) =>
    board.done.flatMap((done) =>
      done.kind === "absence" && done.slip.id === lay.id ? [stamped ? done.slip : lay] : [],
    ),
  );

  if (exams.length + slips.length === 0) return board;

  const lying = new Set([...exams.map(examKey), ...slips.map(({ id }) => id)]);

  return {
    exams: inPlace([...board.exams, ...exams], desk.exams, examKey),
    unsigned: inPlace([...board.unsigned, ...slips], desk.unsigned, ({ id }) => id),
    done: board.done.filter((done) => !lying.has(doneKey(done))),
  };
};

/** The desk once the paper of `key` has closed. */
export const without = (desk: Board, key: string): Board => ({
  ...desk,
  exams: desk.exams.filter((exam) => examKey(exam) !== key),
  unsigned: desk.unsigned.filter(({ id }) => id !== key),
});

/** The board of a screen with room for one paper: the first Klausur, else the first slip. */
export const first = ({ exams, unsigned, done }: Board): Board => ({
  exams: exams.slice(0, 1),
  unsigned: exams.length === 0 ? unsigned.slice(0, 1) : [],
  done,
});

/** The board of a screen with room for every paper. */
export const all = (board: Board) => board;

const papersOf = ({ exams, unsigned }: Board) =>
  [...exams.map(examKey), "", ...unsigned.map(({ id }) => id)].join("\n");

/**
 * The board as a screen shows it, where a finished paper keeps its place with its stamp until
 * `release`. The stamp waits while another page covers the screen, as the one somebody signs on.
 * `landed` counts the stamps of all screens: one that landed on the page above lands here no more.
 * `shows` leaves out the papers the screen doesn't show, which would never close and so never go.
 */
export function useStamped(board: Board, visible: boolean, landed: number, shows = all) {
  const [desk, setDesk] = useState(() => shows(board));
  const [was, setWas] = useState({ visible, landed });
  const back = useBack(visible);
  const lies = shows(onDesk(board, desk, false));

  if (was.visible !== visible || was.landed !== landed) {
    setWas({ visible, landed });

    if (!visible) setDesk(shows(board));
  } else if (papersOf(lies) !== papersOf(desk)) {
    setDesk(lies);
  }

  return {
    shown: back ? shows(onDesk(board, desk, true)) : lies,
    /** The stamped paper of `key` has closed. */
    release: (key: string) => setDesk((now) => without(now, key)),
  };
}

/** Milliseconds a page takes to slide away on iOS, the slowest. */
const slide = 450;

/** Whether the screen shows, once the page that covered it has slid away. */
export function useBack(visible: boolean) {
  const [back, setBack] = useState(visible);

  useEffect(() => {
    const timer = setTimeout(() => setBack(visible), visible ? slide : 0);

    return () => clearTimeout(timer);
  }, [visible]);

  return back && visible;
}
