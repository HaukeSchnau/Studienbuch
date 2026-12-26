import { SubjectSticker } from "@stu/domain-ui/subject/SubjectSticker";
import { Tokens } from "@stu/ui/Tokens";

import { DriftingRow } from "#/ui/DriftingRow.tsx";

import { Demo } from "./Demo.ts";

/**
 * A timetable drifting past, in the app's subject stickers on the course colours. It says "school"
 * faster than any sentence. The row is decoration, so it is hidden from assistive technology;
 * reaching for a tile stops it. The button before it stops everything on the page that moves by
 * itself.
 */
export function SubjectStrip({ still, onToggle }: { still: boolean; onToggle: () => void }) {
  return (
    <div className="subject-strip">
      <button className="motion-switch press" onClick={onToggle} type="button">
        <svg aria-hidden className="motion-switch-icon" viewBox="0 0 16 16">
          <path d={still ? "M4 2v12l10-6z" : "M3 2h3.5v12H3zM9.5 2H13v12H9.5z"} />
        </svg>
        {still ? "Bewegung starten" : "Bewegung anhalten"}
      </button>
      <DriftingRow>
        {Demo.strip.map(({ art, label, slot }, index) => (
          <span
            className="subject-tile"
            key={label}
            // Each tile is further through the same bob, so the row undulates instead of pumping.
            style={{
              animationDelay: `${String(index * -0.28)}s`,
              backgroundColor: Tokens.subject[slot].fill,
            }}
          >
            <SubjectSticker art={art} size={36} />
            {label}
          </span>
        ))}
      </DriftingRow>
    </div>
  );
}
