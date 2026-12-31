import * as Option from "effect/Option";

import { StoreBadges } from "#/domain-ui/StoreBadges.tsx";
import { AppIcon } from "#/domain-ui/Wordmark.tsx";
import { Blob } from "#/ui/Blob.tsx";
import { PointerTracker } from "#/ui/PointerTracker.tsx";
import { Underlined } from "#/ui/Underline.tsx";

import { Demo } from "./Demo.ts";
import { PhoneFrame } from "./PhoneFrame.tsx";
import { CourseScreen, LessonOver, TodayScreen } from "./Screens.tsx";

/**
 * The August composition: the notebook and headline on the left, and two phones of different sizes
 * tilted apart. The Übersicht's wave can be dragged, and a lesson on it opens its sheet inside the
 * phone. The other phone never covers it.
 */
export function Hero({ demo, dispatch }: { demo: Demo.State; dispatch: Demo.Dispatch }) {
  const sheet = Option.flatMap(Option.fromNullishOr(demo.lesson), Demo.sheet);

  const absence = Demo.unsigned(demo.signed).excused
    ? "keine offene Fehlzeit"
    : "die Fehlzeit von gestern";

  return (
    <section className="hero">
      <Blob className="hero-blob-green" duration={26} outline="legacyGreen" tone="green" />
      <Blob
        className="hero-blob-blue"
        duration={31}
        offset={0.35}
        outline="legacyBlue"
        tone="blue"
      />

      <div className="container container-wide hero-grid">
        <div className="hero-heading">
          <AppIcon size="large" />
          <h1 className="hero-title">
            <span className="enter-heading">Das digitale</span>
            <span className="enter-heading enter-late">
              <Underlined>Studienbuch</Underlined>
            </span>
          </h1>
          <p className="hero-lead enter enter-later">
            Stundenplan, Vertretungen, Noten, Fehlzeiten und Hausaufgaben an einem Ort, in der
            Hosentasche und auch ohne Empfang. Noten, Fehlzeiten und Hausaufgaben verschlüsselt dein
            Handy, bevor sie es verlassen.
          </p>
        </div>

        <PointerTracker className="hero-phones">
          <div className="hero-scene" data-sheet={demo.sheetOpen}>
            <PhoneFrame
              className="phone-today"
              label={Option.match(demo.sheetOpen ? sheet : Option.none(), {
                onNone: () =>
                  `Die Übersicht der App: Jetzt ist Deutsch, noch 44 Minuten. Englisch hat eine Vertretung, Biologie fällt aus. Darunter ${absence} und drei Hausaufgaben.`,
                onSome: ({ lesson }) =>
                  `Die Stunde ${[lesson.subject, lesson.off ?? lesson.note, lesson.hours].filter((each) => each !== undefined).join(", ")}, aus der Übersicht geöffnet.`,
              })}
              tab="today"
              wave
              over={Option.match(sheet, {
                onNone: () => null,
                onSome: (each) => (
                  <LessonOver
                    sheet={each}
                    open={demo.sheetOpen}
                    onClose={() => dispatch({ kind: "close" })}
                  />
                ),
              })}
            >
              <TodayScreen
                signed={demo.signed}
                onOpen={(lesson) => dispatch({ kind: "open", lesson })}
              />
            </PhoneFrame>
            <PhoneFrame
              className="phone-course"
              label="Die Kursseite Deutsch mit den Noten."
              still
              tab="grades"
            >
              <CourseScreen course="de" />
            </PhoneFrame>
            <p aria-hidden className="hero-hint">
              Probier's aus: Zieh über die Welle
              <svg className="hero-hint-arrow" viewBox="0 0 34 46">
                <path d="M30 4C8 10 4 28 14 42M14 42 4 34M14 42 20 30" />
              </svg>
            </p>
          </div>
        </PointerTracker>

        <div className="hero-download enter enter-later">
          <p className="hero-download-prompt">Für iPhone, Android und im Browser:</p>
          <StoreBadges tone="canvas" />
          <p className="hero-proof">Die erste Version ist seit 2023 im täglichen Einsatz.</p>
        </div>
      </div>
    </section>
  );
}
