import { LessonSticker } from "@stu/domain-ui/subject/LessonSticker";
import { Flier } from "@stu/ui/Flier";
import { Tokens } from "@stu/ui/Tokens";

import { OverSheets } from "../../ui/OverSheets.tsx";
import { LessonFlight } from "./LessonFlight.ts";

/** A lesson's sticker on its way between its place and its sheet, over both. The root layout has it. */
export function LessonFlightLayer() {
  const { state, lesson, quiet } = LessonFlight.useFlying();
  const tell = LessonFlight.useTell();

  // The sheet has begun to show by the time a sticker leaves, so this lies above it on iOS.
  if (state.at === "home" || state.at === "waiting" || lesson === undefined) return null;

  return (
    <OverSheets>
      <Flier
        state={state}
        size={Tokens.layout.sheetHead.size}
        quiet={quiet}
        onEvent={(event) => tell(state.trip, event)}
      >
        <LessonSticker
          mark={lesson.mark}
          off={lesson.off !== undefined}
          size={Tokens.layout.sheetHead.size}
        />
      </Flier>
    </OverSheets>
  );
}
