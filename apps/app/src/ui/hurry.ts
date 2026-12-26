import type { Question } from "./useConfirm.tsx";

/** How long an `unhurried` question has to stand, and to be left alone, before it takes an answer. */
const patience = 500;

/** Whether an answer to `question` comes too soon after `since`, when it opened or was last pressed. */
export const isHurried = ({ unhurried = false }: Question, since: number) =>
  unhurried && performance.now() - since < patience;
