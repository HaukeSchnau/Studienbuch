import { AbsenceText } from "@stu/domain-ui/absence/AbsenceText";
import { Paperwork } from "@stu/domain-ui/absence/Paperwork";
import { Frame } from "@stu/ui/Frame";
import { Tokens } from "@stu/ui/Tokens";
import { useRefocus } from "@stu/ui/useRefocus";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { HomeworkCard } from "#/domain-ui/app/HomeworkCard.tsx";
import { Site } from "#/domain-ui/Site.ts";
import { Blob } from "#/ui/Blob.tsx";

import { Demo } from "./Demo.ts";
import { PhoneWindow } from "./PhoneFrame.tsx";
import { CourseScreen, MorningScreen, phone, phoneFrame, SignedSlip } from "./Screens.tsx";

function Feature({
  area,
  title,
  children,
  preview,
}: {
  area: string;
  title: string;
  children: ReactNode;
  preview: ReactNode;
}) {
  return (
    <article className={`feature feature-${area} reveal`}>
      <div className="feature-preview">{preview}</div>
      <div className="feature-text">
        <h3>{title}</h3>
        <p>{children}</p>
      </div>
    </article>
  );
}

/**
 * What the app does, each card holding the live component it describes, on one of the app's state
 * colours or on white: two small cards side by side, then the grades and the offline card at
 * full width, so no card stretches beside a taller one.
 */
export function Features({ demo, dispatch }: { demo: Demo.State; dispatch: Demo.Dispatch }) {
  return (
    <section className="section section-canvas features" id={Site.sections.features}>
      <Blob
        className="features-blob"
        duration={24}
        offset={0.6}
        rotate={-18}
        outline="kidney"
        tone="green"
      />
      <div className="container">
        <div className="section-heading">
          <h2>Der Schulalltag auf einen Blick</h2>
          <p>
            Das Papier-Studienbuch kann eine Sache sehr gut: alles an einem Ort sammeln. Genau das
            macht die App, nur dass sie mitdenkt.
          </p>
        </div>

        <div className="feature-grid reveal-group">
          <Feature
            area="timetable"
            preview={
              <PhoneWindow
                clock={Demo.morningClock}
                height={400}
                label="Die Übersicht am Morgen: Los geht’s um 8:00. Englisch hat eine Vertretung, Biologie fällt aus."
                wave
              >
                <MorningScreen />
              </PhoneWindow>
            }
            title="Stundenplan und Vertretungen"
          >
            Der Plan kommt direkt aus dem Stundenplan deiner Schule. Was heute ausfällt oder
            vertreten wird, steht morgens in der Übersicht.
          </Feature>

          <Feature
            area="grades"
            preview={
              <PhoneWindow
                height={646}
                label="Die Kursseite Mathematik: Stand, Klausuren und Mündlich als Zahlen, darunter die Noten auf einer Linie durch das Halbjahr."
              >
                <CourseScreen course="ma" />
              </PhoneWindow>
            }
            title="Noten"
          >
            Klausuren und mündliche Noten getrennt, mit deinem Stand in jedem Kurs und dem Schnitt
            über alle.
          </Feature>

          <Feature
            area="absences"
            preview={<Slips demo={demo} dispatch={dispatch} />}
            title="Fehlzeiten"
          >
            Fehlzeiten eintragen, auf dem Handy unterschreiben lassen und sehen, wessen Unterschrift
            noch fehlt.
          </Feature>

          <Offline demo={demo} dispatch={dispatch} />
        </div>
      </div>
    </section>
  );
}

/**
 * Yesterday's absence to have signed, line by line up to the stamp, above one that has it. In the app
 * a line opens the page to sign on; here the hand has written already.
 */
function Slips({ demo, dispatch }: { demo: Demo.State; dispatch: Demo.Dispatch }) {
  // The line loses its button once it is signed, so the desk takes the keyboard's focus.
  const desk = useRefocus();
  const slip = Demo.unsigned(demo.signed);
  const missing = slip.signers.filter((signer) => signer.status === "Missing");

  return (
    <Frame.Provider value={phoneFrame}>
      <Frame.Pictured value>
        <View style={styles.desk}>
          <View ref={desk.ref} tabIndex={-1}>
            <Paperwork
              exams={[]}
              slips={[slip]}
              today={Demo.date}
              // The stamped slip keeps its place, as it does for a screen reader in the app.
              reader
              onSign={(_, signer) => {
                desk.refocus();
                dispatch({ kind: "sign", signer });
              }}
              onSettle={nothing}
              onStamp={nothing}
              onClosed={nothing}
            />
          </View>
          {/* The stamp announces itself. */}
          <p aria-live="polite" className="visually-hidden">
            {demo.signed === 0 || slip.excused ? "" : AbsenceText.missing(missing)}
          </p>
          <div aria-hidden inert>
            <SignedSlip slip={Demo.absences[2]} />
          </div>
        </View>
      </Frame.Pictured>
    </Frame.Provider>
  );
}

const styles = StyleSheet.create({
  // As wide as on a phone.
  desk: {
    width: "100%",
    maxWidth: phone - 2 * Tokens.layout.margin,
    marginHorizontal: "auto",
    gap: Tokens.space.sm,
  },
});

const nothing = () => undefined;

/**
 * Offline is what paper can do and most school apps can't, so it takes the full width, and the
 * visitor can feel it rather than read it: the phone is in a dead spot, so a ticked homework waits
 * on the device and goes out by itself once the signal is back.
 */
function Offline({ demo, dispatch }: { demo: Demo.State; dispatch: Demo.Dispatch }) {
  const toggle = (homework: string) => {
    dispatch({ kind: "tick", homework });
    setTimeout(() => dispatch({ kind: "synced", homework }), Demo.signalDelays.back);
    setTimeout(
      () => dispatch({ kind: "settled" }),
      Demo.signalDelays.back + Demo.signalDelays.settle,
    );
  };

  const waiting = demo.outbox.length;
  const synced = demo.signal === "synced";

  return (
    <article className="feature feature-offline reveal">
      <div className="feature-offline-text">
        <h3>Funktioniert auch ohne Empfang</h3>
        <p>
          Studienbuch speichert alles zuerst auf deinem Gerät. Hak im Funkloch eine Aufgabe ab: Sie
          wartet auf dem Handy und geht raus, sobald du die App wieder mit Netz öffnest. Und die App
          öffnet sich mit deinen Daten statt mit einem Ladebalken.
        </p>
      </div>
      <div className="feature-offline-preview">
        <HomeworkCard
          homework={demo.homework}
          today={Demo.date}
          onToggle={toggle}
          status={
            <span className="signal" data-signal={demo.signal}>
              <svg aria-hidden className="signal-icon" viewBox="0 0 24 24">
                <path
                  d={
                    synced ? "M5 12.5l4.5 4.5L19 7.5" : "M4 18h2M9 18v-4M14 18v-7M19 18V7M3 4l18 16"
                  }
                />
              </svg>
              {synced
                ? "Wieder Netz, abgeglichen"
                : waiting === 0
                  ? "Kein Netz"
                  : `Kein Netz, ${String(waiting)} ${waiting === 1 ? "Änderung wartet" : "Änderungen warten"}`}
            </span>
          }
        />
      </div>
    </article>
  );
}
