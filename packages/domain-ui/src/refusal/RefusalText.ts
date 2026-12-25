/**
 * What a device says when the server, or the device itself, refused one of its changes: the card's
 * title, and one sentence per refusal tag (m1-screens.md, "Refusal sentences"). A tag from a newer
 * server gets `fallback`.
 */
import type { Studienbuch } from "@stu/core";

export * as RefusalText from "./RefusalText.ts";

export const title = "Nicht übernommen";

export const fallback = "Der Server hat die Änderung abgelehnt.";

/** Under the sentence once "Nochmal versuchen" was refused again. */
export const retryFailed = "Auch der neue Versuch wurde nicht übernommen.";

/** Over the changes that could only fail with the card's own, such as a signature on its absence. */
export const hanging = "Damit wurde auch nicht übernommen:";

/** For a change whose entry was missing when it ran and is on the device now. */
export const entryIsBack = "Der Eintrag dazu fehlte noch. Jetzt ist er da, versuch es noch einmal.";

// Every refusal a command can end with, so a new or renamed tag doesn't compile until it has its
// sentence.
const sentences = {
  "Homework.NotFound": "Diese Hausaufgabe wurde auf einem anderen Gerät gelöscht.",
  "Homework.TooManyPhotos":
    "An dieser Hausaufgabe hängen schon vier Fotos. Vielleicht hast du auf einem anderen Gerät eins hinzugefügt.",
  "Grade.CourseNotChosen":
    "Dieser Kurs ist in diesem Halbjahr nicht in deiner Kurswahl. Vielleicht hast du ihn auf einem anderen Gerät abgewählt.",
  "Grade.OffScale": "Diesen Wert gibt es in diesem Halbjahr nicht.",
  "Grade.NotFound": "Diese Note wurde auf einem anderen Gerät gelöscht.",
  "Absence.CourseNotChosen":
    "Dieser Kurs ist in diesem Halbjahr nicht in deiner Kurswahl. Vielleicht hast du ihn auf einem anderen Gerät abgewählt.",
  "Absence.AlreadyRecorded":
    "Für diesen Kurs hast du an einem dieser Tage schon gefehlt. Vielleicht hast du die Fehlzeit auf einem anderen Gerät eingetragen.",
  "Absence.NotFound": "Diese Fehlzeit wurde auf einem anderen Gerät gelöscht.",
  "ExamSubjects.NotExamSubject":
    "Dieses Fach ist nicht mehr eins deiner Prüfungsfächer. Vielleicht hast du es auf einem anderen Gerät geändert.",
  "ExamSubjects.OffScale": "Ein Prüfungsergebnis hat ganze Punkte von 0 bis 15.",
  "Enrollment.UnknownTerm": "Dieses Halbjahr gibt es an deiner Schule nicht.",
  "Enrollment.TermEnded":
    "Dieses Halbjahr ist vorbei. Seine Kurswahl lässt sich nicht mehr ändern.",
  "Enrollment.ClassRequired": "Wähl zuerst deine Klasse, dann deine Kurse.",
  "Enrollment.CourseNotOffered": "Dieser Kurs wird in diesem Halbjahr nicht angeboten.",
  "Enrollment.TwoInOneGroup": "Von diesen Kursen kannst du nur einen wählen.",
  "Enrollment.InvalidId":
    "Diese Kurswahl nennt etwas, das es an deiner Schule nicht gibt. Aktualisiere die App.",
  "CourseHistory.TermOpen":
    "Dieses Halbjahr läuft noch. Seine Kurse änderst du im Profil unter „Profil und Kurse“.",
  "CourseHistory.KurswahlHeld":
    "Für dieses Halbjahr gilt deine Kurswahl. Vielleicht hast du sie auf einem anderen Gerät getroffen.",
  "CourseHistory.NoCourses": "Wähl mindestens einen Kurs.",
  "Sync.NotMember": "Dein Konto hat auf dieses Notizbuch keinen Zugriff mehr.",
  "Sync.NotAllowed": "Hier darfst du nichts ändern.",
  "Sync.Locked": "Dieser Eintrag ist bestätigt und lässt sich nicht mehr ändern.",
  "Sync.BadEnvelope": "Die Änderung kam beschädigt beim Server an. Versuch es noch einmal.",
  "Sync.TooLarge": "Die Änderung ist zu groß. Kürz den Text oder zeichne einfacher.",
  "Sync.UnknownMutator": "Diese Änderung kennt der Server nicht mehr. Aktualisiere die App.",
  "Sync.InvalidArgs": "Der Server konnte die Änderung nicht lesen. Aktualisiere die App.",
  // The device refuses this itself: the row came from a newer app, or its key is locked here.
  "SyncClient.Unreadable":
    "Dieses Gerät kann den Eintrag noch nicht lesen. Entsperr dein Notizbuch oder aktualisiere die App und versuch es noch einmal.",
  // The device refuses this itself when a mutator gives rows of two tables one id, which is a bug.
  "SyncClient.IdTaken":
    "Diese Änderung hätte einen anderen Eintrag überschrieben, weil die App beiden dieselbe ID gibt. Das ist ein Fehler in der App.",
  // The device decides this itself for an old change whose record the server deleted after 90 days.
  "SyncClient.OutcomeUnknown":
    "Diese Änderung ist schon älter, und der Server weiß nicht mehr, ob er sie übernommen hat. Prüf den Eintrag und mach die Änderung noch einmal, wenn sie fehlt.",
  // The server took no upload of a photo, so the device refuses its command itself.
  "SyncClient.BlobQuotaFull":
    "Dein Speicherplatz für Fotos ist voll. Lösch Fotos, die du nicht mehr brauchst. Ihr Platz wird nach etwa fünf Wochen frei.",
  "SyncClient.BlobNotAllowed": "Für dein Konto sind Fotos gerade nicht freigeschaltet.",
  // The device lacks the photo of its own command, which is a bug.
  "SyncClient.BlobLost":
    "Das Foto ist nicht mehr auf diesem Gerät. Das ist ein Fehler in der App. Mach das Foto noch einmal.",
  // After the device wiped itself; the server never sends it yet.
  "Sync.DeviceRevoked":
    "Dieses Gerät wurde aus deinem Konto entfernt. Seine Daten wurden gelöscht.",
  "Tx.RowExists": "Diesen Eintrag gibt es schon.",
  "Tx.RowMissing": "Diesen Eintrag gibt es nicht mehr.",
  "Tx.InvalidRow": "Der Eintrag ist ungültig.",
  "Tx.InvalidId": "Der Eintrag ist ungültig.",
  // A NUL or a lone surrogate, which Postgres can't store.
  "CanonicalJson.Unrepresentable":
    "Der Text enthält ein Zeichen, das sich nicht speichern lässt. Entfern es und versuch es noch einmal.",
} as const satisfies Record<Studienbuch.RefusalTag, string>;

// Tags no command ends with any more, for the refusals a device still holds from before.
const retired = {
  "Homework.CourseNotChosen":
    "Dieser Kurs ist nicht mehr in deiner Kurswahl. Vielleicht hast du ihn auf einem anderen Gerät abgewählt.",
};

// No command ends with it: this device's own database failed, as when its storage is full.
const device = {
  SqlError:
    "Dieses Gerät konnte die Änderung nicht speichern. Vielleicht ist sein Speicher voll. Schaff Platz und versuch es noch einmal.",
};

const byTag: ReadonlyMap<string, string> = new Map(
  Object.entries({ ...retired, ...device, ...sentences }),
);

/** The sentence for a refusal's tag. */
export const sentence = (reason: { readonly _tag: string }): string =>
  byTag.get(reason._tag) ?? fallback;
