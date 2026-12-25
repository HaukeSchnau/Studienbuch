import type { WaysIn as Api } from "@stu/api/WaysIn";
import { CivilTime, DateText, DeviceName, type Notebook } from "@stu/core";
import { Wrapper } from "@stu/e2ee/schemas";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Dates } from "../../ui/Dates.ts";

// "Geräte und Schlüssel": every way into the account as rows, built from the wrappers a renewal
// would seal to outward, so a wrapper no row explains still shows. Names are hints the devices
// wrote into the notebook; marks and "Dieses Gerät" come from the server's ids (ADR 0043).

export * as WaysIn from "./WaysIn.ts";

/** A device that never wrote its name: one that never opened the notebook, or an older release. */
export const unnamed = "Anderes Gerät";

/** What names the rows: this device's own name, and what each session wrote into the notebook. */
export interface Names {
  readonly here: string;
  readonly bySession: (session: string) => Option.Option<string>;
}

interface Base {
  /** Unique among the rows, for ticks and React keys. */
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  /** The wrappers of the account's key the row stands for. */
  readonly wrappers: ReadonlyArray<string>;
}

export interface Device extends Base {
  readonly kind: "device";
  readonly session: string;
  readonly current: boolean;
  /** "11.12.2026 um 14:02", to the minute, so two phones of one day differ. */
  readonly signedIn: string;
}

export interface Passkey extends Base {
  readonly kind: "passkey";
  readonly passkey: string;
  readonly credentialId: string;
  /** When it was added and on which device, and when it last opened the notebook. */
  readonly facts: string;
  /** What names it apart from the student's other passkeys, such as "1Password". */
  readonly name: Option.Option<string>;
  /** When a renewal left its link out, until it is used again (`Api.Passkey.linkDroppedAt`). */
  readonly droppedAt: Option.Option<DateTime.Utc>;
}

export interface Card extends Base {
  readonly kind: "card";
  /** The student has it (`Keys.Listed.confirmed`). */
  readonly confirmed: boolean;
}

/** A wrapper no row explains, such as a passkey link whose passkey is gone. */
export interface Unknown extends Base {
  readonly kind: "unknown";
}

export type Row = Device | Passkey | Card | Unknown;

/** The rows of one list, by section. */
export interface Rows {
  readonly devices: ReadonlyArray<Device>;
  readonly passkeys: ReadonlyArray<Passkey>;
  /** The Notfallkarte that counts, which every check for a way back reads. */
  readonly card: Option.Option<Card>;
  /** New ones that open the notebook until the student confirms one, or another device does. */
  readonly waiting: Option.Option<Card>;
  readonly unknown: ReadonlyArray<Unknown>;
}

/**
 * When a device was last there, by calendar day in Germany's zone as `Dates` reads it. The server
 * notes it once in 24 hours, so the device may have been there after any day but today.
 */
const lastActive = (at: DateTime.Utc, now: DateTime.Utc) => {
  const ago = CivilTime.daysUntil(Dates.date(at), Dates.date(now));

  return ago === 0
    ? "zuletzt aktiv heute"
    : `mindestens bis ${ago === 1 ? "gestern" : `zum ${Dates.day(at)}`} aktiv`;
};

const joined = (separator: string, ...all: ReadonlyArray<string | undefined>) =>
  all.filter((part) => part !== undefined && part !== "").join(separator);

const parts = (...all: ReadonlyArray<string | undefined>) => joined(" · ", ...all);

/**
 * What a passkey is called: the password manager Better Auth names by its AAGUID, else a security
 * key for a credential bound to one device over USB, NFC or Bluetooth, else plain "Passkey", as
 * Apple's read, which send no AAGUID.
 */
export const passkeyTitle = (passkey: Api.Passkey) =>
  passkey.provider !== null
    ? `Passkey · ${passkey.provider}`
    : isSecurityKey(passkey)
      ? "Sicherheitsschlüssel"
      : "Passkey";

const isSecurityKey = ({ deviceType, transports }: Api.Passkey) =>
  deviceType === "singleDevice" &&
  transports.some((transport) => ["usb", "nfc", "ble"].includes(transport));

/**
 * Whether the account's Notfallkarte, if any, is one the student confirmed: nobody may have the code
 * of one that waits. A card with no wrapper listed counts by its login alone, as after a restore.
 */
export const cardCounts = (wrappers: Api.List["keys"]["wrappers"]) => {
  const cards = wrappers.filter(({ statement }) => statement.kind === Wrapper.kindByte.code);

  return cards.length === 0 || cards.some(({ confirmed }) => confirmed);
};

/** What a row says of a passkey that opens the notebook again once it is used here. */
export const opensAgain = "öffnet dein Notizbuch wieder, wenn du ihn hier einmal benutzt";

/**
 * The account's ways in as rows: this device first, then the others by sign-in. Where the notebook
 * is `locked`, no passkey opens it again by its use there.
 */
export const rows = (list: Api.List, names: Names, now: DateTime.Utc, locked = false): Rows => {
  const addedBy = new Map(list.added.map(({ wrapperId, session }) => [wrapperId, session]));
  const listed = list.keys.opening;
  const sessionOf = (wrapper: string) => Option.fromNullishOr(addedBy.get(wrapper));

  const nameOf = (session: string) =>
    list.devices.some((device) => device.current && device.id === session)
      ? Option.some(names.here)
      : names.bySession(session);

  // The device that added the oldest of `wrappers`, as "auf iPhone".
  const on = (wrappers: ReadonlyArray<Api.Added["wrapperId"]>) =>
    Option.fromNullishOr(wrappers[0]).pipe(
      Option.flatMap(sessionOf),
      Option.flatMap(nameOf),
      Option.map((name) => `auf ${name}`),
      Option.getOrUndefined,
    );

  const ofKind = (kind: number) => listed.filter(({ statement }) => statement.kind === kind);

  const devices = [...list.devices]
    .sort((a, b) => Number(b.current) - Number(a.current))
    .map((device): Device => {
      const signedIn = DateText.dayAtTime(DateTime.toEpochMillis(device.signedInAt));

      const wrappers = ofKind(Wrapper.kindByte.device)
        .filter(({ statement }) => Option.contains(sessionOf(statement.id), device.id))
        .map(({ statement }) => statement.id);

      const opens = wrappers.length > 0 ? "öffnet dein Notizbuch" : undefined;

      return {
        kind: "device",
        key: `device:${device.id}`,
        session: device.id,
        current: device.current,
        signedIn,
        title: device.current ? names.here : Option.getOrElse(nameOf(device.id), () => unnamed),
        detail: device.current
          ? parts("Dieses Gerät", opens)
          : parts(`Angemeldet am ${signedIn}, ${lastActive(device.renewedAt, now)}`, opens),
        wrappers,
      };
    });

  const links = ofKind(Wrapper.kindByte.prf);

  const passkeys = list.passkeys.map((passkey): Passkey => {
    const wrappers = links
      .filter(({ statement }) => statement.credentialId === passkey.credentialId)
      .map(({ statement }) => statement.id);

    const facts = parts(
      passkey.createdAt === null
        ? undefined
        : joined(" ", `Hinzugefügt am ${Dates.day(passkey.createdAt)}`, on(wrappers)),
      passkey.lastUsed === null
        ? undefined
        : `öffnete dein Notizbuch zuletzt am ${Dates.day(passkey.lastUsed)}`,
      passkey.backedUp ? "synchronisiert" : undefined,
    );

    return {
      kind: "passkey",
      key: `passkey:${passkey.id}`,
      passkey: passkey.id,
      credentialId: passkey.credentialId,
      title: passkeyTitle(passkey),
      facts,
      name: Option.fromNullishOr(
        passkey.provider ?? (isSecurityKey(passkey) ? "Sicherheitsschlüssel" : null),
      ),
      droppedAt: Option.fromNullishOr(passkey.linkDroppedAt),
      detail: parts(
        facts,
        wrappers.length > 0
          ? "öffnet dein Notizbuch"
          : passkey.linkDroppedAt === null || locked
            ? "meldet dich nur an"
            : opensAgain,
      ),
      wrappers,
    };
  });

  const made = (cardsMade: typeof listed) => {
    const [oldest] = cardsMade;

    return oldest === undefined
      ? undefined
      : joined(" ", `Erstellt am ${Dates.day(oldest.createdAt)}`, on([oldest.statement.id]));
  };

  const all = ofKind(Wrapper.kindByte.code);
  const codes = all.filter((code) => code.confirmed);
  const unconfirmed = all.filter((code) => !code.confirmed);

  const card = Option.map(
    Option.fromNullishOr(cardCounts(listed) ? list.card : null),
    (found): Card => ({
      kind: "card",
      key: "card",
      confirmed: true,
      title: "Notfallkarte",
      detail: parts(
        made(codes),
        found.lastUsed === null ? undefined : `zuletzt benutzt am ${Dates.day(found.lastUsed)}`,
        found.signsIn ? "meldet dich an" : undefined,
      ),
      wrappers: codes.map(({ statement }) => statement.id),
    }),
  );

  const waiting = Option.map(Option.fromNullishOr(made(unconfirmed)), (since): Card => ({
    kind: "card",
    key: "card:waiting",
    confirmed: false,
    title: "Neue Notfallkarte",
    detail: parts(since, "noch nicht bestätigt"),
    wrappers: unconfirmed.map(({ statement }) => statement.id),
  }));

  const explained = new Set(
    [...devices, ...passkeys, ...cards({ card, waiting })].flatMap((row) => row.wrappers),
  );

  const unknown = listed.flatMap(({ statement, createdAt }): ReadonlyArray<Unknown> =>
    explained.has(statement.id)
      ? []
      : [
          {
            kind: "unknown",
            key: `unknown:${statement.id}`,
            title: "Unbekannter Zugang",
            detail: `Hinzugefügt am ${Dates.day(createdAt)}`,
            wrappers: [statement.id],
          },
        ],
  );

  return { devices, passkeys, card, waiting, unknown };
};

/** Both rows of Notfallkarten, the one that counts first. */
export const cards = ({ card, waiting }: Pick<Rows, "card" | "waiting">) => [
  ...Option.toArray(card),
  ...Option.toArray(waiting),
];

/** What a removal names: other devices' sessions, passkeys and the card. */
export interface Chosen {
  readonly sessions: ReadonlySet<string>;
  readonly passkeys: ReadonlySet<string>;
  /** The Notfallkarte that counts, which takes the ones that wait with it. */
  readonly card: boolean;
  /** Only the ones that wait. */
  readonly unconfirmed: boolean;
}

/** The ways in that `rows` shows as ticks in `keys`, plus the devices `removing` names. */
export const chosen = (
  all: Rows,
  keys: ReadonlySet<string>,
  removing: ReadonlyArray<string> = [],
): Chosen => ({
  sessions: new Set([
    ...removing,
    ...all.devices.filter((row) => keys.has(row.key)).map((row) => row.session),
  ]),
  passkeys: new Set(all.passkeys.filter((row) => keys.has(row.key)).map((row) => row.passkey)),
  card: Option.exists(all.card, (row) => keys.has(row.key)),
  unconfirmed: Option.exists(all.waiting, (row) => keys.has(row.key)),
});

/**
 * The wrappers a renewal leaves out: the removed devices' own, the chosen card's and every passkey
 * link, since none says which passkey made it (ADR 0043). A passkey links itself again on its next
 * use here, and the renewal itself links the one at hand (`NotebookKeys.nextKey`).
 */
export const dropped = (list: Api.List, all: Rows, choice: Chosen): ReadonlySet<string> => {
  const links = list.keys.opening
    .map(({ statement }) => statement)
    .filter(({ kind }) => kind === Wrapper.kindByte.prf)
    .map(({ id }) => id);

  return new Set([
    ...all.devices.filter((row) => choice.sessions.has(row.session)).flatMap((row) => row.wrappers),
    ...cards(all)
      .filter((row) => choice.card || (choice.unconfirmed && !row.confirmed))
      .flatMap((row) => row.wrappers),
    ...links,
  ]);
};

/** The passkey at hand by its credential, which the renewal links, unless the student removes it. */
const linking = (all: Rows, choice: Chosen, atHand: Option.Option<string>) =>
  Option.filter(atHand, (credentialId) =>
    all.passkeys.some(
      (row) => row.credentialId === credentialId && !choice.passkeys.has(row.passkey),
    ),
  );

/**
 * Whether `row` opens the notebook by itself once the wrappers `left` are gone and the passkey
 * `links`, by its credential, has a new link.
 */
const opens = (row: Row, left: ReadonlySet<string>, links: Option.Option<string>) =>
  row.wrappers.some((wrapper) => !left.has(wrapper)) ||
  (row.kind === "passkey" && Option.contains(links, row.credentialId));

/**
 * Whether the removed device, or a device no longer signed in, added any of the row's ways in: a
 * hint, not a judgement, since the student's own passkey made on the lost phone carries it too.
 */
export const marked = (list: Api.List, row: Row, removing: ReadonlySet<string>) => {
  if (row.kind === "unknown") return true;

  if (row.kind === "device") return false;

  const live = new Set(list.devices.map((device) => device.id));
  const addedBy = new Map(list.added.map(({ wrapperId, session }) => [wrapperId, session]));

  return row.wrappers.some((wrapper) => {
    const session = addedBy.get(wrapper) ?? null;

    return (
      session === null || removing.has(session) || (row.kind === "passkey" && !live.has(session))
    );
  });
};

/**
 * The passkeys that keep signing in but lose every link to the notebook in this removal, so they
 * open it again only once used here ("Passkey jetzt verbinden").
 */
export const reconnecting = (
  all: Rows,
  choice: Chosen,
  drops: ReadonlySet<string>,
  links: Option.Option<string> = Option.none(),
) =>
  all.passkeys.filter(
    (row) =>
      !choice.passkeys.has(row.passkey) && row.wrappers.length > 0 && !opens(row, drops, links),
  );

/** Whether anything but this device opens the notebook in `all`, by the terms of `opens`. */
export const opensElsewhere = (
  all: Rows,
  left: ReadonlySet<string> = new Set(),
  links: Option.Option<string> = Option.none(),
) =>
  [...all.devices.filter((row) => !row.current), ...all.passkeys, ...Option.toArray(all.card)].some(
    (row) => opens(row, left, links),
  );

/** What still opens the notebook of a student whose passkey only signs in. */
export type LeftToOpen = "this-device" | "other-device";

/** One read of the list as rows. */
export interface Listed {
  readonly rows: Rows;
  /** The notebook is locked or behind here, so this device removes devices only. */
  readonly devicesOnly: boolean;
  /**
   * The server takes a new card or passkey link. While a renewal is due it doesn't, and passkey
   * links open the notebook only until then.
   */
  readonly takesNew: boolean;
}

/**
 * Whether the account's passkeys only sign in and no card opens the notebook either, and what does.
 * Not where nothing can be linked: on a device that can't open it, or while a renewal is due. The other device may be one
 * the student doesn't have any more: the server lists an installation that is gone for up to 90 days.
 */
export const passkeyUnlinked = ({
  rows: all,
  devicesOnly,
  takesNew,
}: Listed): Option.Option<LeftToOpen> =>
  devicesOnly ||
  !takesNew ||
  all.passkeys.length === 0 ||
  linked(all).length > 0 ||
  Option.exists(all.card, (card) => card.wrappers.length > 0)
    ? Option.none()
    : Option.some(opensElsewhere(all) ? "other-device" : "this-device");

/** The passkeys that open the notebook again once they are used here, where a new link can be made. */
export const toLinkAgain = ({ rows: all, devicesOnly, takesNew }: Listed) =>
  devicesOnly || !takesNew
    ? []
    : all.passkeys.filter((row) => row.wrappers.length === 0 && Option.isSome(row.droppedAt));

/** What the notice above the tabs says about a passkey that doesn't open the notebook. */
export interface PasskeyNotice {
  /** What stays when no passkey and no card opens the notebook. None where one does. */
  readonly left: Option.Option<LeftToOpen>;
  /** The passkey that opened it until a renewal. None where the passkeys only ever signed in. */
  readonly again: Option.Option<{
    readonly name: Option.Option<string>;
    /** Names the passkey and the renewal, so the notice comes back only after the next one. */
    readonly key: string;
  }>;
}

/**
 * The notice while a passkey doesn't open the notebook (`passkeyUnlinked`): it stays where that is
 * the only way back. Where another passkey or the card opens it, the notice only says so for a
 * passkey a renewal left out, until the student put it away, who may not hold it now. `seen` are
 * the notices they put away, none while the device still reads them.
 */
export const passkeyNotice = (
  now: Listed,
  seen: Option.Option<ReadonlyArray<string>>,
): Option.Option<PasskeyNotice> => {
  const left = passkeyUnlinked(now);

  const again = toLinkAgain(now).flatMap(({ passkey, name, droppedAt }) =>
    Option.toArray(droppedAt).map((at) => ({
      name,
      key: `${passkey}:${DateTime.toEpochMillis(at)}`,
    })),
  );

  if (Option.isSome(left)) {
    return Option.some({ left, again: Option.fromNullishOr(again[0]) });
  }

  return seen.pipe(
    Option.flatMap((keys) => Option.fromNullishOr(again.find(({ key }) => !keys.includes(key)))),
    Option.map((passkey) => ({ left, again: Option.some(passkey) })),
  );
};

/**
 * Whether this device opens the notebook and nothing else does. Not while a renewal is due, when the
 * list lacks links that still open it.
 */
export const opensOnlyHere = ({ rows: all, devicesOnly, takesNew }: Listed) =>
  !devicesOnly && takesNew && !opensElsewhere(all);

/**
 * What "Geräte und Schlüssel" says about a passkey that only signed in: asks the student to use it
 * there, or that the one `linkedHere`, by its credential, opens the notebook, for as long as it does.
 */
export const linkStep = (
  now: Listed,
  linkedHere: Option.Option<string>,
): "ask" | "linked" | "nothing" =>
  Option.isSome(passkeyUnlinked(now))
    ? "ask"
    : linked(now.rows).some((row) => Option.contains(linkedHere, row.credentialId))
      ? "linked"
      : "nothing";

/**
 * What the question before a removal adds when nothing but this device opens the notebook after it,
 * with how the student could lose it then (`NotebookKeys.lossHere`).
 * Where nothing else did before, the removal changes nothing about that.
 */
export const lastWayElsewhere = (
  all: Rows,
  drops: ReadonlySet<string>,
  loss: string,
  links: Option.Option<string> = Option.none(),
): Option.Option<string> =>
  opensElsewhere(all) && !opensElsewhere(all, drops, links)
    ? Option.some(`Danach öffnet nur noch dieses Gerät dein Notizbuch. ${loss}`)
    : Option.none();

/**
 * What a question says when the server didn't answer what else opens the notebook than the device
 * it would lose: this one, also before "Abmelden", or another one a locked device removes.
 */
export const unchecked = (without: "dieses Gerät" | "das andere Gerät") =>
  `Dieses Gerät kann gerade nicht prüfen, ob du dein Notizbuch auch ohne ${without} öffnen kannst.`;

/** What a question before a removal adds, and whether it offers "Notfallkarte erstellen". */
export interface RemovalWarning {
  readonly paragraphs: ReadonlyArray<string>;
  readonly offerCard: boolean;
}

/**
 * The warning before removing the row `key`, from the list `read` for the question; none when the
 * server didn't answer. A new card also takes the place of the one a student removes.
 */
export const removalWarning = (
  read: Option.Option<{
    readonly list: Api.List;
    readonly rows: Rows;
    readonly atHand: Option.Option<string>;
  }>,
  key: string,
  loss: string,
): RemovalWarning =>
  Option.match(read, {
    onNone: () => ({ paragraphs: [unchecked("dieses Gerät")], offerCard: false }),
    onSome: ({ list, rows: all, atHand }) => {
      const choice = chosen(all, new Set([key]));
      const links = linking(all, choice, atHand);
      const last = lastWayElsewhere(all, dropped(list, all, choice), loss, links);

      return { paragraphs: Option.toArray(last), offerCard: Option.isSome(last) };
    },
  });

/** The passkeys that open the notebook in `all`. One that only ever signed in isn't among them. */
export const linked = (all: Rows) => all.passkeys.filter((row) => row.wrappers.length > 0);

/** "iPhone entfernen", or "iPhone und 2 weitere entfernen". */
export const removeLabel = (name: string, others: number) =>
  others === 0 ? `${name} entfernen` : `${name} und ${others} weitere entfernen`;

/** A device in a sentence, with its article: "das iPhone", or "das andere Gerät" when it's unnamed. */
export const theDevice = (name: string) => (name === unnamed ? "das andere Gerät" : `das ${name}`);

/** "auf dem iPhone", or "auf dem anderen Gerät". */
export const onDevice = (name: string) =>
  name === unnamed ? "auf dem anderen Gerät" : `auf dem ${name}`;

/** What the review step shows and sends for removing `removing` with the rows ticked in `keys`. */
export interface Review {
  readonly choice: Chosen;
  /** The wrappers the renewal leaves out; none when the notebook is locked here, as no renewal goes. */
  readonly dropped: ReadonlySet<string>;
  /** The passkeys that lose every link in this removal (`reconnecting`). */
  readonly reconnecting: ReadonlySet<string>;
  /** The other rows the removed device or an ended session added, shown first. */
  readonly marked: ReadonlyArray<Row>;
  /** The other rows. */
  readonly kept: ReadonlyArray<Row>;
  /** The rows that open the notebook once the renewal is through, without another step. */
  readonly keeps: ReadonlyArray<Row>;
  /** How many ways in go besides the removed device. */
  readonly others: number;
  /** What the student has to know first when the last way into the notebook goes with it. */
  readonly last: Option.Option<string>;
}

/** On a locked device, before it removes the last device that opens the notebook. */
const lockedOut =
  "Danach öffnet kein Gerät mehr dein Notizbuch, und deine Einträge sind weg. Niemand kann sie zurückholen, auch Studienbuch nicht. Hast du das Gerät noch? Dann erstell dort zuerst eine Notfallkarte.";

/**
 * The review step for removing the device of session `removing`. Ticks stay only on rows that
 * remain. A device whose notebook is `locked` removes devices only and sends no renewal, so it
 * drops nothing and nothing reconnects.
 */
export const review = (
  list: Api.List,
  all: Rows,
  removing: string,
  ticks: ReadonlySet<string>,
  locked: boolean,
  loss: string,
  /** The credential of the passkey at hand, which links itself again (`PasskeyAtHand`). */
  atHand: Option.Option<string> = Option.none(),
): Review => {
  const removed = new Set([removing]);

  const others = [...all.devices, ...all.passkeys, ...cards(all), ...all.unknown].filter(
    (row) => !(row.kind === "device" && row.session === removing),
  );

  const tickable = (row: Row) =>
    row.kind === "device" ? !row.current : row.kind !== "unknown" && !locked;

  const present = new Set(others.flatMap((row) => (tickable(row) ? [row.key] : [])));
  const choice = chosen(all, new Set([...ticks].filter((key) => present.has(key))), [removing]);
  const drops = locked ? new Set<string>() : dropped(list, all, choice);
  const links = locked ? Option.none<string>() : linking(all, choice, atHand);

  // A locked device renews nothing, so only the removed devices' own wrappers go for now.
  const gone = all.devices.filter((row) => choice.sessions.has(row.session));
  const ended = new Set(gone.flatMap((row) => row.wrappers));

  return {
    choice,
    dropped: drops,
    reconnecting: new Set(
      locked ? [] : reconnecting(all, choice, drops, links).map((row) => row.key),
    ),
    marked: others.filter((row) => marked(list, row, removed)),
    kept: others.filter((row) => !marked(list, row, removed)),
    keeps: others.filter(
      (row) => row.kind !== "unknown" && opens(row, locked ? ended : drops, links),
    ),
    others:
      choice.sessions.size - 1 + choice.passkeys.size + Number(choice.card || choice.unconfirmed),
    last: !locked
      ? lastWayElsewhere(all, drops, loss, links)
      : opensElsewhere(all) && !opensElsewhere(all, ended)
        ? Option.some(lockedOut)
        : Option.none(),
  };
};

/**
 * How an account's email address goes: by what stays, a card that signs in (`card`) or a passkey that
 * opens the notebook. Else a card comes first, in place of one that only opens (`new-card`) or as the
 * only one, or `later`, after a due renewal, before which the server takes none. `none`: nothing stays.
 */
export type WithoutAddress = "card" | "passkey" | "new-card" | "first-card" | "later" | "none";

/** `WithoutAddress` as the server's list says, which refuses by the same rule (`AccountAddress`). */
export const withoutAddress = ({ card, passkeys, keys }: Api.List): WithoutAddress => {
  const opens = {
    card: keys.wrappers.some(
      ({ statement, confirmed }) => confirmed && statement.kind === Wrapper.kindByte.code,
    ),
    // A link whose passkey is gone opens nothing any more.
    passkey: keys.wrappers.some(
      ({ statement }) =>
        statement.kind === Wrapper.kindByte.prf &&
        passkeys.some((passkey) => passkey.credentialId === statement.credentialId),
    ),
  };

  // `signsIn` is true for the login of a card that waits, too.
  const signsIn = card?.signsIn === true && cardCounts(keys.wrappers);

  if (opens.card && !signsIn) return keys.renewal ? "later" : "new-card";

  if (keys.records.length > 0 && !opens.card && !opens.passkey) {
    return keys.renewal ? "later" : "first-card";
  }

  return signsIn ? "card" : passkeys.length > 0 ? "passkey" : "none";
};

const decodeName = Schema.decodeUnknownOption(DeviceName.Name);

/**
 * What `deviceName.set` writes so the other devices can name this one, if anything: its name
 * under its session in the notebook, when the notebook holds another or none.
 */
export const naming = (
  session: Option.Option<string>,
  names: ReadonlyMap<string, string>,
  notebook: Option.Option<Notebook.Id>,
  here: string,
): Option.Option<typeof DeviceName.set.args.Type> =>
  Option.all({ notebook, session, name: decodeName(here.slice(0, 80)) }).pipe(
    Option.filter(({ session: id, name }) => names.get(DeviceName.idOf(id)) !== name),
  );
