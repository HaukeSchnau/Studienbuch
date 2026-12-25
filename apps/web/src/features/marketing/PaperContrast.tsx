import { Demo } from "./Demo.ts";
import { PhoneWindow } from "./PhoneFrame.tsx";
import { AbsencesScreen } from "./Screens.tsx";

/** What the booklet did to the days, in their order. */
const wear = [
  { className: "", trail: "" },
  { className: "paper-struck", trail: "" },
  { className: "paper-smudge", trail: " ent…" },
];

/**
 * Why the product exists, shown rather than said: the same three days of absences, in the paper
 * booklet and in the app. The paper is drawn, not photographed: ruled lines, a coffee ring, a
 * crossed-out entry and a missing signature are enough for anyone who has held one.
 */
export function PaperContrast() {
  return (
    <section className="section section-canvas paper-contrast">
      <div className="container">
        <div className="paper-compare reveal-group">
          <div className="paper-side reveal">
            <p className="paper-label">Vorher</p>
            <div aria-hidden className="paper-page">
              <span className="paper-coffee" />
              <p className="paper-heading">Fehlzeiten</p>
              {Demo.absences.map((slip, index) => (
                <p className={`paper-line ${wear[index]?.className ?? ""}`} key={slip.id}>
                  {`${Demo.dated(slip)} ${String(slip.lessons)} Std.${wear[index]?.trail ?? ""}`}
                </p>
              ))}
              <p className="paper-signature">Unterschrift</p>
              <span className="paper-signature-line" />
            </div>
          </div>

          <p aria-hidden className="paper-arrow">
            →
          </p>

          <div className="paper-side reveal app-settle">
            <p className="paper-label paper-label-app">Nachher</p>
            <div className="paper-app">
              <PhoneWindow
                height={624}
                label="Fehlzeiten in der App: Donnerstag, 1. Oktober, mit Unterschriften für Eltern, Deutsch und Spanisch und dem Stempel „entschuldigt“. Darunter zwei weitere, beide erledigt, und der Satz: Ob das als Entschuldigung genügt, entscheidet deine Schule."
              >
                <AbsencesScreen />
              </PhoneWindow>
            </div>
          </div>
        </div>

        <p className="paper-caption">
          Ein Studienbuch aus Papier geht verloren, wird nass und ist am Ende des Halbjahres kaum
          noch zu entziffern. Dieselben Einträge in der App sind nachvollziehbar und immer dabei.
        </p>
      </div>
    </section>
  );
}
