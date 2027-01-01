import { useAtom, useAtomValue } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { download } from "../../infra/device/download.ts";
import { PdfFile } from "../../infra/pdf/PdfFile.ts";
import { ProblemBox } from "../account/AccountForm.tsx";
import { AccountState } from "../account/AccountState.ts";
import { KeysState } from "./KeysState.ts";

/**
 * Whether a new card can go out as a PDF: where the platform hands over a file (a download on the
 * web, the print sheet on phones), and not on a public computer, whose downloads the next person
 * finds.
 */
export function useCardPdf() {
  const keepsNothing = AsyncResult.getOrElse(useAtomValue(AccountState.keepsNothing), () => true);

  return Option.isSome(download) && !keepsNothing;
}

/**
 * "Als PDF sichern oder drucken" under a new card, where `useCardPdf` allows it. `signsIn` for a card
 * that signs in for sure (`CardPdf.document`).
 */
export function CardPdfButton({
  text,
  signsIn = false,
}: {
  readonly text: Redacted.Redacted;
  readonly signsIn?: boolean;
}) {
  const [saved, save] = useAtom(KeysState.cardPdf);

  // Loads the writer while the card shows, so the press hands the file over at once.
  useAtomValue(PdfFile.writer);

  if (!useCardPdf()) return null;

  return (
    <>
      <Button
        kind="secondary"
        label="Als PDF sichern oder drucken"
        block
        onPress={() => save({ text, signsIn })}
      />
      {AsyncResult.isFailure(saved) && !saved.waiting ? (
        <ProblemBox>
          Die Druckansicht hat sich nicht geöffnet. Versuch es noch einmal, oder schreib den Code
          ab.
        </ProblemBox>
      ) : null}
    </>
  );
}
