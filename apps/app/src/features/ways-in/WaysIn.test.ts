import { assert, describe, expect, it } from "@effect/vitest";
import { Devices } from "@stu/api/Devices";
import { Keys } from "@stu/api/Keys";
import { WaysIn as Api } from "@stu/api/WaysIn";
import { DeviceName, Notebook } from "@stu/core";
import { AccountKey, Wrapper } from "@stu/e2ee/schemas";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { WaysIn } from "./WaysIn.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

/** A listed wrapper; the rows read only its id, kind and credential. */
const wrapper = (
  id: string,
  kind: keyof typeof Wrapper.kindByte,
  credentialId = "",
  confirmed = true,
) =>
  Keys.Listed.make({
    statement: Wrapper.Statement.make({
      format: 1,
      suite: 1,
      id,
      accountId: "lena",
      kind: Wrapper.kindByte[kind],
      place: kind === "code" ? "card" : "",
      credentialId,
      publicKey: new Uint8Array(1),
      anchorGeneration: 0,
      endorsedGeneration: 0,
      endorsement: new Uint8Array(1),
    }),
    createdAt: at("2026-12-09T10:00:00Z"),
    own: false,
    confirmed,
  });

const device = (id: string, current: boolean) =>
  Devices.Device.make({
    id,
    current,
    signedInAt: at("2026-08-14T08:00:00Z"),
    renewedAt: at("2026-12-06T08:00:00Z"),
  });

const passkey = (
  id: string,
  credentialId: string,
  provider: string | null,
  linkDroppedAt: DateTime.Utc | null = null,
) =>
  Api.Passkey.make({
    id,
    credentialId,
    aaguid: null,
    provider,
    deviceType: "multiDevice",
    backedUp: true,
    transports: ["internal"],
    createdAt: at("2026-10-03T08:00:00Z"),
    lastUsed: provider === null ? at("2026-12-05T08:00:00Z") : null,
    linkDroppedAt,
  });

// Lena's iPad holds the key. Her iPhone is lost; whoever has it added a 1Password passkey and
// hid a link under her own passkey. A session that "Kurz bestätigen" replaced linked it once too.
const added: ReadonlyArray<readonly [string, string | null, Keys.Listed]> = [
  ["ipad-device", "ipad", wrapper("ipad-device", "device")],
  ["iphone-device", "iphone", wrapper("iphone-device", "device")],
  ["laptop-device", "laptop", wrapper("laptop-device", "device")],
  ["own-ipad", "ipad", wrapper("own-ipad", "prf", "cred-own")],
  ["own-iphone", "iphone", wrapper("own-iphone", "prf", "cred-own")],
  ["own-replaced", "replaced", wrapper("own-replaced", "prf", "cred-own")],
  ["planted", "iphone", wrapper("planted", "prf", "cred-own")],
  ["thief", "iphone", wrapper("thief", "prf", "cred-1pw")],
  ["gone", "ipad", wrapper("gone", "prf", "cred-gone")],
  ["card", "ipad", wrapper("card", "code")],
];

const listOf = (ways: typeof added) =>
  Api.List.make({
    devices: [device("iphone", false), device("ipad", true), device("laptop", false)],
    passkeys: [passkey("pk-own", "cred-own", null), passkey("pk-1pw", "cred-1pw", "1Password")],
    card: Api.Card.make({ signsIn: false, lastUsed: null }),
    added: ways.map(([wrapperId, session]) => Api.Added.make({ wrapperId, session })),
    keys: Keys.State.make({
      records: [],
      wrappers: ways.map(([, , listed]) => listed),
      renewal: false,
      staged: [],
      renewalWaitsUntil: null,
      newPasswordUntil: null,
      untilRenewal: [],
      droppedCard: false,
      droppedLink: false,
      restoredTo: null,
    }),
    fresh: true,
  });

const list = listOf(added);

/** The account started its notebook's key. Only that it did counts here. */
const record = AccountKey.Record.make({
  format: 1,
  suite: 1,
  accountId: "lena",
  generation: 0,
  reset: false,
  signingKey: new Uint8Array(1),
  sealingKey: new Uint8Array(1),
  signature: new Uint8Array(1),
});

const names: WaysIn.Names = {
  here: "iPad",
  bySession: (session) =>
    Option.fromNullishOr(({ iphone: "iPhone", laptop: "Chrome auf Windows" } as const)[session]),
};

const rows = WaysIn.rows(list, names, at("2026-12-11T12:00:00Z"));
const listed = added.map(([id]) => id);

/** What the renewal seals to once `keys` are ticked and the iPhone goes. */
const removing = (keys: ReadonlyArray<string>) => {
  const choice = WaysIn.chosen(rows, new Set(keys), ["iphone"]);
  const dropped = WaysIn.dropped(list, rows, choice);

  return {
    kept: listed.filter((id) => !dropped.has(id)),
    reconnecting: WaysIn.reconnecting(rows, choice, dropped).map((row) => row.passkey),
  };
};

describe("WaysIn", () => {
  it("builds the rows from the wrappers outward: this device first, and a link no passkey explains as its own row", () => {
    expect({
      devices: rows.devices.map((row) => [row.title, row.wrappers]),
      here: rows.devices[0]?.detail,
      others: rows.devices.slice(1).map((row) => row.detail),
      passkeys: rows.passkeys.map((row) => [row.title, row.wrappers]),
      own: rows.passkeys[0]?.detail,
      card: Option.map(rows.card, (row) => row.wrappers),
      unknown: rows.unknown.map((row) => [row.title, row.wrappers]),
    }).toEqual({
      devices: [
        ["iPad", ["ipad-device"]],
        ["iPhone", ["iphone-device"]],
        ["Chrome auf Windows", ["laptop-device"]],
      ],
      here: "Dieses Gerät · öffnet dein Notizbuch",
      // In Germany's zone: 08:00 UTC is 10:00 in summer time.
      others: [
        "Angemeldet am 14.08.2026 um 10:00, mindestens bis zum 06.12.2026 aktiv · öffnet dein Notizbuch",
        "Angemeldet am 14.08.2026 um 10:00, mindestens bis zum 06.12.2026 aktiv · öffnet dein Notizbuch",
      ],
      passkeys: [
        ["Passkey", ["own-ipad", "own-iphone", "own-replaced", "planted"]],
        ["Passkey · 1Password", ["thief"]],
      ],
      own: "Hinzugefügt am 03.10.2026 auf iPad · öffnete dein Notizbuch zuletzt am 05.12.2026 · synchronisiert · öffnet dein Notizbuch",
      card: Option.some(["card"]),
      unknown: [["Unbekannter Zugang", ["gone"]]],
    });
  });

  it("marks what the lost phone or an ended session added, and drops those links without a tick", () => {
    const lost = new Set(["iphone"]);

    assert.deepStrictEqual(
      {
        marked: [...rows.devices, ...rows.passkeys, ...rows.unknown].flatMap((row) =>
          WaysIn.marked(list, row, lost) ? [row.key] : [],
        ),
        card: Option.exists(rows.card, (row) => WaysIn.marked(list, row, lost)),
        nothingTicked: removing([]),
      },
      {
        marked: ["passkey:pk-own", "passkey:pk-1pw", "unknown:gone"],
        card: false,
        // Both passkeys still sign in, and open the notebook again once used here.
        nothingTicked: {
          kept: ["ipad-device", "laptop-device", "card"],
          reconnecting: ["pk-own", "pk-1pw"],
        },
      },
    );
  });

  it("asks for no second use of the passkey at hand, which links itself again, unless it goes too", () => {
    const only = {
      ...rows,
      devices: rows.devices.filter((row) => row.current || row.session === "iphone"),
      passkeys: rows.passkeys.filter((row) => row.passkey === "pk-own"),
      card: Option.none<WaysIn.Card>(),
    };

    // Used while an earlier renewal is due, which takes no link before it.
    const unlinked = {
      ...only,
      passkeys: only.passkeys.map((row) => ({ ...row, wrappers: [] })),
    };

    const stepOf = (
      all: WaysIn.Rows,
      atHand: Option.Option<string>,
      ...ticks: ReadonlyArray<string>
    ) => {
      const { reconnecting, last, keeps } = WaysIn.review(
        list,
        all,
        "iphone",
        new Set(ticks),
        false,
        "",
        atHand,
      );

      return {
        reconnecting: [...reconnecting],
        warns: Option.isSome(last),
        keeps: keeps.map((row) => row.key),
      };
    };

    const step = (atHand: Option.Option<string>, ...ticks: ReadonlyArray<string>) =>
      stepOf(only, atHand, ...ticks);

    assert.deepStrictEqual(
      {
        none: step(Option.none()),
        another: step(Option.some("cred-1pw")),
        atHand: step(Option.some("cred-own")),
        removed: step(Option.some("cred-own"), "passkey:pk-own"),
        notYetLinked: stepOf(unlinked, Option.some("cred-own")),
      },
      {
        none: { reconnecting: ["passkey:pk-own"], warns: true, keeps: ["device:ipad"] },
        another: { reconnecting: ["passkey:pk-own"], warns: true, keeps: ["device:ipad"] },
        atHand: { reconnecting: [], warns: false, keeps: ["device:ipad", "passkey:pk-own"] },
        removed: { reconnecting: [], warns: true, keeps: ["device:ipad"] },
        notYetLinked: { reconnecting: [], warns: false, keeps: ["device:ipad", "passkey:pk-own"] },
      },
    );
  });

  it("drops what is ticked with the lost phone: another device, a passkey with every link, the card", () => {
    assert.deepStrictEqual(removing(["device:laptop", "passkey:pk-1pw", "card"]), {
      kept: ["ipad-device"],
      reconnecting: ["pk-own"],
    });
  });

  // Lena made a new card on the iPhone and closed the app before she confirmed it.
  it("gives a card nobody confirmed its own row, which goes alone, and goes with the one that counts", () => {
    const next = ["next", "iphone", wrapper("next", "code", "", false)] as const;
    const both = listOf([...added, next]);
    const only = listOf([...added.filter(([id]) => id !== "card"), next]);
    const now = at("2026-12-11T12:00:00Z");
    const all = WaysIn.rows(both, names, now);

    const goes = (key: string) => {
      const choice = WaysIn.chosen(all, new Set([key]));
      const drops = WaysIn.dropped(both, all, choice);

      return {
        names: { card: choice.card, unconfirmed: choice.unconfirmed },
        cards: ["card", "next"].filter((id) => drops.has(id)),
      };
    };

    assert.deepStrictEqual(
      {
        counts: Option.map(all.card, (row) => row.wrappers),
        waits: Option.map(all.waiting, ({ title, detail }) => [title, detail]),
        unknown: all.unknown.map((row) => row.wrappers),
        waitingGoes: goes("card:waiting"),
        cardGoes: goes("card"),
        // Nothing here is a way back yet.
        alone: Option.isNone(WaysIn.rows(only, names, now).card),
      },
      {
        counts: Option.some(["card"]),
        waits: Option.some([
          "Neue Notfallkarte",
          "Erstellt am 09.12.2026 auf iPhone · noch nicht bestätigt",
        ]),
        unknown: rows.unknown.map((row) => row.wrappers),
        waitingGoes: { names: { card: false, unconfirmed: true }, cards: ["next"] },
        cardGoes: { names: { card: true, unconfirmed: false }, cards: ["card", "next"] },
        alone: true,
      },
    );
  });

  it("says before a removal when nothing but this device opens the notebook after it", () => {
    const only = (kept: "passkey" | "card" | "both" | "nothing"): WaysIn.Rows => ({
      devices: rows.devices.filter((row) => row.current),
      passkeys: rows.passkeys
        .filter((row) => row.passkey === "pk-1pw")
        .map((row) => ({
          ...row,
          wrappers: kept === "card" || kept === "nothing" ? [] : ["thief"],
        })),
      card: kept === "card" || kept === "both" ? rows.card : Option.none(),
      waiting: Option.none(),
      unknown: [],
    });

    const warns = (all: WaysIn.Rows, ...drops: ReadonlyArray<string>) =>
      Option.isSome(WaysIn.lastWayElsewhere(all, new Set(drops), ""));

    assert.deepStrictEqual(
      {
        // The passkey that stays only signs in, so it's no way back.
        onlyCard: warns(only("card"), "card"),
        // "Nur noch dieses Gerät" would be wrong.
        cardWithOtherDevice: warns({ ...only("card"), devices: rows.devices }, "card"),
        onlyPasskey: warns(only("passkey"), "thief"),
        cardOfTwo: warns(only("both"), "card"),
        bothAtOnce: warns(only("both"), "card", "thief"),
        // A passkey that only signs in: nothing else opened the notebook before either.
        nothingBefore: warns(only("nothing")),
        // Signed in, but its notebook is locked, so it's no way back.
        lockedOtherDevice: warns(
          {
            ...only("card"),
            devices: rows.devices.map((row) => (row.current ? row : { ...row, wrappers: [] })),
          },
          "card",
        ),
        lastOtherDevice: warns(
          { ...only("nothing"), devices: rows.devices },
          "iphone-device",
          "laptop-device",
        ),
      },
      {
        onlyCard: true,
        cardWithOtherDevice: false,
        onlyPasskey: true,
        cardOfTwo: false,
        bothAtOnce: true,
        nothingBefore: false,
        lockedOtherDevice: true,
        lastOtherDevice: true,
      },
    );
    assert.deepStrictEqual(WaysIn.removalWarning(Option.none(), "card", ""), {
      paragraphs: [WaysIn.unchecked("dieses Gerät")],
      offerCard: false,
    });
  });

  it("says on a locked device when it removes the last other device that opens the notebook", () => {
    const here = { ...rows, passkeys: [], card: Option.none<WaysIn.Card>() };

    const warns = (all: WaysIn.Rows, ...ticks: ReadonlyArray<string>) =>
      Option.isSome(WaysIn.review(list, all, "iphone", new Set(ticks), true, "").last);

    assert.deepStrictEqual(
      {
        laptopStays: warns(here),
        laptopGoesToo: warns(here, "device:laptop"),
        cardStays: warns({ ...here, card: rows.card }, "device:laptop"),
        passkeyOnlySignsIn: warns(
          { ...here, passkeys: rows.passkeys.map((row) => ({ ...row, wrappers: [] })) },
          "device:laptop",
        ),
      },
      { laptopStays: false, laptopGoesToo: true, cardStays: false, passkeyOnlySignsIn: true },
    );
  });

  it("asks to secure the notebook until something really opens it, not once a passkey signed in", () => {
    const passkey = (wrappers: ReadonlyArray<string>, lastUsed: string | null = null) =>
      rows.passkeys.slice(0, 1).map((row) => ({
        ...row,
        wrappers,
        facts: lastUsed === null ? row.facts : `zuletzt benutzt am ${lastUsed}`,
      }));

    const here: WaysIn.Rows = {
      devices: rows.devices.filter((row) => row.current),
      passkeys: [],
      card: Option.none(),
      waiting: Option.none(),
      unknown: [],
    };

    const unlinked = (
      all: Partial<WaysIn.Rows>,
      { devicesOnly = false, takesNew = true }: Partial<WaysIn.Listed> = {},
    ) => WaysIn.passkeyUnlinked({ rows: { ...here, ...all }, devicesOnly, takesNew });

    assert.deepStrictEqual(
      {
        signsInOnly: unlinked({ passkeys: passkey([]) }),
        // Locked, or behind a renewal: nothing can be linked before it opens.
        notOpenHere: unlinked({ passkeys: passkey([]) }, { devicesOnly: true }),
        // The list leaves out a link that still opens the notebook, as after an operator's lock.
        renewalDue: unlinked({ passkeys: passkey([]) }, { takesNew: false }),
        usedHereAndSignsInOnly: unlinked({
          passkeys: passkey([], "25.12.2026"),
        }),
        linked: unlinked({ passkeys: passkey(["new"]) }),
        card: unlinked({ passkeys: passkey([]), card: rows.card }),
        otherDevice: unlinked({
          passkeys: passkey([]),
          devices: rows.devices,
        }),
        otherDeviceAndLinked: unlinked({
          passkeys: passkey(["new"]),
          devices: rows.devices,
        }),
        noPasskey: unlinked({}),
      },
      {
        signsInOnly: Option.some("this-device"),
        notOpenHere: Option.none(),
        renewalDue: Option.none(),
        usedHereAndSignsInOnly: Option.some("this-device"),
        linked: Option.none(),
        card: Option.none(),
        // A second phone, or an installation that is gone and still listed.
        otherDevice: Option.some("other-device"),
        otherDeviceAndLinked: Option.none(),
        noPasskey: Option.none(),
      },
    );
  });

  it("knows when this device alone opens the notebook", () => {
    const here: WaysIn.Rows = {
      devices: rows.devices.filter((row) => row.current),
      passkeys: [],
      card: Option.none(),
      waiting: Option.none(),
      unknown: [],
    };

    const only = (
      all: Partial<WaysIn.Rows>,
      { devicesOnly = false, takesNew = true }: Partial<Omit<WaysIn.Listed, "rows">> = {},
    ) => WaysIn.opensOnlyHere({ rows: { ...here, ...all }, devicesOnly, takesNew });

    assert.deepStrictEqual(
      {
        nothingElse: only({}),
        // The student may not have it.
        unconfirmedCard: only({
          waiting: Option.map(rows.card, (card) => ({ ...card, confirmed: false })),
        }),
        notOpenHere: only({}, { devicesOnly: true }),
        // The list lacks links that still open it.
        renewalDue: only({}, { takesNew: false }),
        card: only({ card: rows.card }),
        otherDevice: only({ devices: rows.devices }),
      },
      {
        nothingElse: true,
        unconfirmedCard: true,
        notOpenHere: false,
        renewalDue: false,
        card: false,
        otherDevice: false,
      },
    );
  });

  it("says that a passkey opens the notebook only as long as the one used here does", () => {
    const step = (links: Readonly<Record<string, ReadonlyArray<string>>>, used?: string) =>
      WaysIn.linkStep(
        {
          rows: {
            ...rows,
            card: Option.none(),
            passkeys: rows.passkeys.slice(0, 1).flatMap((row) =>
              Object.entries(links).map(([credentialId, wrappers]) => ({
                ...row,
                credentialId,
                wrappers,
              })),
            ),
          },
          devicesOnly: false,
          takesNew: true,
        },
        Option.fromUndefinedOr(used),
      );

    assert.deepStrictEqual(
      {
        before: step({ mine: [] }),
        used: step({ mine: ["new"] }, "mine"),
        // The student then removes it on the same page, or a removal elsewhere cuts its link.
        removed: step({}, "mine"),
        removedBesideAnother: step({ another: ["other"] }, "mine"),
        linkCut: step({ mine: [] }, "mine"),
        linkedElsewhere: step({ mine: ["new"] }),
      },
      {
        before: "ask",
        used: "linked",
        removed: "nothing",
        removedBesideAnother: "nothing",
        linkCut: "ask",
        linkedElsewhere: "nothing",
      },
    );
  });

  /** The list of an account with these passkeys, whose `linked` ones open the notebook. */
  const withPasskeys = (
    passkeys: ReadonlyArray<Api.Passkey>,
    {
      linked = [],
      due = false,
      card = false,
      locked = false,
    }: {
      readonly linked?: ReadonlyArray<string>;
      readonly due?: boolean;
      readonly card?: boolean;
      readonly locked?: boolean;
    } = {},
  ) => {
    const links = linked.map((credentialId) =>
      wrapper(`link-${credentialId}`, "prf", credentialId),
    );

    const others = [wrapper("ipad-device", "device"), ...(card ? [wrapper("card", "code")] : [])];

    const now = Api.List.make({
      devices: [device("ipad", true)],
      passkeys,
      card: card ? Api.Card.make({ signsIn: false, lastUsed: null }) : null,
      added: [Api.Added.make({ wrapperId: "ipad-device", session: "ipad" })],
      keys: Keys.State.make({
        records: [],
        wrappers: due ? others : [...others, ...links],
        untilRenewal: due ? links : [],
        droppedLink: false,
        renewal: due,
        staged: [],
        renewalWaitsUntil: null,
        newPasswordUntil: null,
        droppedCard: false,
        restoredTo: null,
      }),
      fresh: true,
    });

    return {
      list: now,
      rows: WaysIn.rows(now, names, at("2026-12-25T12:00:00Z"), locked),
      devicesOnly: locked,
      takesNew: !due,
    };
  };

  const renewed = at("2026-12-25T11:00:00Z");

  it("says what a passkey does before the renewal, after it and once used, and never 'wieder' of one that only signed in", () => {
    const own = (droppedAt: DateTime.Utc | null) => [
      passkey("pk-own", "cred-own", null, droppedAt),
      passkey("pk-1pw", "cred-1pw", "1Password"),
    ];

    const says = (now: WaysIn.Listed) => ({
      rows: now.rows.passkeys.map((row) => row.detail.split(" · ").at(-1)),
      toLinkAgain: WaysIn.toLinkAgain(now).map((row) => row.passkey),
    });

    assert.deepStrictEqual(
      {
        due: says(withPasskeys(own(null), { linked: ["cred-own"], due: true })),
        renewed: renewed.pipe(own, withPasskeys, says),
        used: says(withPasskeys(own(null), { linked: ["cred-own"] })),
        // A new link needs the key, so the passkey does nothing on a locked device.
        locked: says(withPasskeys(own(renewed), { locked: true })),
      },
      {
        due: { rows: ["öffnet dein Notizbuch", "meldet dich nur an"], toLinkAgain: [] },
        renewed: { rows: [WaysIn.opensAgain, "meldet dich nur an"], toLinkAgain: ["pk-own"] },
        used: { rows: ["öffnet dein Notizbuch", "meldet dich nur an"], toLinkAgain: [] },
        locked: { rows: ["meldet dich nur an", "meldet dich nur an"], toLinkAgain: [] },
      },
    );
  });

  it("names the passkeys a removal leaves out also while an earlier renewal is due", () => {
    const review = (due: boolean) => {
      const now = withPasskeys([passkey("pk-own", "cred-own", null)], {
        linked: ["cred-own"],
        due,
      });

      const { dropped, reconnecting, keeps } = WaysIn.review(
        now.list,
        now.rows,
        "iphone",
        new Set(),
        false,
        "",
      );

      return {
        dropped: [...dropped],
        reconnecting: [...reconnecting],
        keeps: keeps.map((row) => row.key),
      };
    };

    const said = {
      dropped: ["link-cred-own"],
      reconnecting: ["passkey:pk-own"],
      keeps: ["device:ipad"],
    };

    assert.deepStrictEqual({ due: review(true), none: review(false) }, { due: said, none: said });
  });

  it("keeps the notice about a passkey a renewal left out where nothing else opens the notebook, and shows it once elsewhere", () => {
    const left = passkey("pk-1pw", "cred-1pw", "1Password", renewed);
    const other = passkey("pk-own", "cred-own", null);
    const key = `pk-1pw:${DateTime.toEpochMillis(renewed)}`;
    const again = Option.some({ name: Option.some("1Password"), key });

    const notice = (now: WaysIn.Listed) =>
      [Option.none(), Option.some([]), Option.some([key])].map((seen) =>
        WaysIn.passkeyNotice(now, seen),
      );

    const stays = Option.some({ left: Option.some("this-device"), again });
    const once = Option.some({ left: Option.none(), again });

    assert.deepStrictEqual(
      {
        onlyWay: notice(withPasskeys([left, other])),
        besideCard: notice(withPasskeys([left], { card: true })),
        besidePasskey: notice(withPasskeys([left, other], { linked: ["cred-own"] })),
        neverOpened: notice(withPasskeys([other], { card: true })),
        whileDue: notice(withPasskeys([other], { linked: ["cred-own"], due: true })),
      },
      {
        // Also while the device still reads what the student put away.
        onlyWay: [stays, stays, stays],
        besideCard: [Option.none(), once, Option.none()],
        besidePasskey: [Option.none(), once, Option.none()],
        neverOpened: [Option.none(), Option.none(), Option.none()],
        whileDue: [Option.none(), Option.none(), Option.none()],
      },
    );
  });

  it("says heute and gestern by Germany's calendar day, across the clock changes", () => {
    const lastActive = (renewed: string, now: string) =>
      WaysIn.rows(
        Api.List.make({
          devices: [
            Devices.Device.make({
              id: "phone",
              current: false,
              signedInAt: at("2026-01-05T08:00:00Z"),
              renewedAt: at(renewed),
            }),
          ],
          passkeys: [],
          card: null,
          added: [],
          keys: Keys.State.make({
            records: [],
            wrappers: [],
            renewal: false,
            staged: [],
            renewalWaitsUntil: null,
            newPasswordUntil: null,
            droppedCard: false,
            untilRenewal: [],
            droppedLink: false,
            restoredTo: null,
          }),
          fresh: true,
        }),
        names,
        at(now),
      ).devices[0]?.detail.replace(/^[^,]*, /u, "");

    assert.deepStrictEqual(
      [
        // 00:30 on the Monday after the spring switch (29.03.), used on Sunday at 12:00.
        lastActive("2026-03-29T10:00:00Z", "2026-03-29T22:30:00Z"),
        // Midnight exactly, starting that Monday.
        lastActive("2026-03-29T10:00:00Z", "2026-03-29T22:00:00Z"),
        // 00:30 on the Monday after the autumn switch (25.10.), used on Sunday at 12:00. Minus 24
        // hours also lands on Sunday; the next row is the one the long Sunday breaks.
        lastActive("2026-10-25T11:00:00Z", "2026-10-25T23:30:00Z"),
        // 23:30 on that 25-hour Sunday, used on Saturday at 12:00.
        lastActive("2026-10-24T10:00:00Z", "2026-10-25T22:30:00Z"),
        // A normal day: today, yesterday, two days ago.
        lastActive("2026-12-11T07:00:00Z", "2026-12-11T12:00:00Z"),
        lastActive("2026-12-10T22:59:00Z", "2026-12-11T12:00:00Z"),
        lastActive("2026-12-09T22:59:00Z", "2026-12-11T12:00:00Z"),
        // Across the year.
        lastActive("2026-12-31T12:00:00Z", "2027-01-01T08:00:00Z"),
      ],
      [
        "mindestens bis gestern aktiv",
        "mindestens bis gestern aktiv",
        "mindestens bis gestern aktiv",
        "mindestens bis gestern aktiv",
        "zuletzt aktiv heute",
        "mindestens bis gestern aktiv",
        "mindestens bis zum 09.12.2026 aktiv",
        "mindestens bis gestern aktiv",
      ],
    );
  });

  // A device without the key sends no renewal, so it must not say that links are dropped.
  it("drops and reconnects nothing where the notebook is locked, and takes only device ticks there", () => {
    const keys = new Set(["device:laptop", "passkey:pk-1pw", "card"]);
    const locked = WaysIn.review(list, rows, "iphone", keys, true, "");
    const open = WaysIn.review(list, rows, "iphone", keys, false, "");

    assert.deepStrictEqual(
      {
        locked: [
          [...locked.choice.sessions],
          [...locked.choice.passkeys],
          locked.choice.card,
          locked.dropped.size,
          locked.reconnecting.size,
          locked.others,
        ],
        lockedKeeps: locked.keeps.map((row) => row.key),
        open: [[...open.choice.sessions], [...open.choice.passkeys], open.choice.card, open.others],
        marked: open.marked.map((row) => row.key),
      },
      {
        locked: [["iphone", "laptop"], [], false, 0, 0, 1],
        lockedKeeps: ["device:ipad", "passkey:pk-own", "passkey:pk-1pw", "card"],
        open: [["iphone", "laptop"], ["pk-1pw"], true, 3],
        marked: ["passkey:pk-own", "passkey:pk-1pw", "unknown:gone"],
      },
    );
  });

  // What the question before "E-Mail-Adresse entfernen" goes by.
  it("lets an address go only where a card or a passkey leads to account and notebook", () => {
    const { devices, passkeys, card, added, fresh } = list;

    const signInOnly = [passkey("pk-new", "cred-unlinked", null)];
    const cardLoginOnly = Api.Card.make({ signsIn: true, lastUsed: null });
    const signsInToo = Api.Card.make({ signsIn: true, lastUsed: null });

    const without = (
      left: Partial<Pick<Api.List, "card" | "passkeys">>,
      {
        records = [record],
        renewal = false,
        cards = "counts",
      }: {
        readonly records?: ReadonlyArray<AccountKey.Record>;
        readonly renewal?: boolean;
        /** The card's wrapper, or both of a card that counts and a newer one that waits. */
        readonly cards?: "counts" | "waits" | "both";
      } = {},
    ) => {
      // A restore can take a card's wrapper and leave its login.
      const code = left.card === null || left.card === cardLoginOnly;

      const keys = Keys.State.make({
        records,
        wrappers: [
          ...list.keys.wrappers.filter(
            ({ statement }) =>
              statement.kind !== Wrapper.kindByte.code || (!code && cards !== "waits"),
          ),
          ...(cards === "counts" ? [] : [wrapper("next", "code", "", false)]),
        ],
        renewal,
        staged: [],
        renewalWaitsUntil: null,
        newPasswordUntil: null,
        untilRenewal: [],
        droppedLink: false,
        droppedCard: false,
        restoredTo: null,
      });

      return WaysIn.withoutAddress(
        Api.List.make({ devices, passkeys, card, added, keys, fresh, ...left }),
      );
    };

    expect({
      cardThatOpens: without({}),
      cardThatSignsIn: without({ card: Api.Card.make({ signsIn: true, lastUsed: null }) }),
      cardThatOpensNoMore: without({ card: cardLoginOnly, passkeys: signInOnly }),
      passkeyThatOpens: without({ card: null }),
      passkeyThatSignsIn: without({ card: null, passkeys: signInOnly }),
      devicesOnly: without({ card: null, passkeys: [] }),
      noNotebookYet: without({ card: null, passkeys: signInOnly }, { records: [] }),
      nothing: without({ card: null, passkeys: [] }, { records: [] }),
      // The server takes no new card before the renewal.
      cardThatOpensInRenewal: without({}, { renewal: true }),
      cardThatSignsInInRenewal: without({ card: signsInToo }, { renewal: true }),
      devicesOnlyInRenewal: without({ card: null, passkeys: [] }, { renewal: true }),
      // Nobody may have the code of a card that waits, also of one whose login signs in already.
      onlyAWaitingCard: without({ passkeys: [] }, { cards: "waits" }),
      waitingCardWithALogin: without({ card: signsInToo, passkeys: [] }, { cards: "waits" }),
      besideTheOneThatCounts: without({ card: signsInToo, passkeys: [] }, { cards: "both" }),
      waitingCardInRenewal: without({ passkeys: [] }, { cards: "waits", renewal: true }),
    }).toEqual({
      cardThatOpens: "new-card",
      cardThatSignsIn: "card",
      cardThatOpensNoMore: "first-card",
      passkeyThatOpens: "passkey",
      passkeyThatSignsIn: "first-card",
      devicesOnly: "first-card",
      noNotebookYet: "passkey",
      nothing: "none",
      cardThatOpensInRenewal: "later",
      cardThatSignsInInRenewal: "card",
      devicesOnlyInRenewal: "later",
      onlyAWaitingCard: "first-card",
      waitingCardWithALogin: "first-card",
      besideTheOneThatCounts: "card",
      waitingCardInRenewal: "later",
    });
  });

  it("names the button after the lost device and counts the rest", () => {
    assert.deepStrictEqual(
      [
        WaysIn.removeLabel("iPhone", 0),
        WaysIn.removeLabel("iPhone", 2),
        WaysIn.theDevice("iPhone"),
        WaysIn.onDevice(WaysIn.unnamed),
      ],
      ["iPhone entfernen", "iPhone und 2 weitere entfernen", "das iPhone", "auf dem anderen Gerät"],
    );
  });
});

/** The names the notebook holds, by the session each device wrote its own under. */
const namesOf = (entries: ReadonlyArray<readonly [string, string]>) =>
  new Map(entries.map(([session, name]) => [DeviceName.idOf(session), name]));

it("writes this device's name only where the notebook lacks it", () => {
  const notebook = Option.some(Notebook.Id.make("notebook"));

  const named = (held: ReadonlyMap<string, string>, here: string) =>
    Option.map(
      WaysIn.naming(Option.some("laptop"), held, notebook, here),
      ({ session, name }) => `${session} ${name}`,
    );

  assert.deepStrictEqual(
    [
      named(new Map(), "Chrome auf macOS"),
      named(namesOf([["laptop", "Chrome auf macOS"]]), "Chrome auf macOS"),
      named(namesOf([["laptop", "Safari auf macOS"]]), "Chrome auf macOS"),
      named(namesOf([["phone", "Chrome auf macOS"]]), "Chrome auf macOS"),
      named(new Map(), "   "),
      Option.map(WaysIn.naming(Option.none(), new Map(), notebook, "iPhone"), () => "written"),
      Option.map(
        WaysIn.naming(Option.some("laptop"), new Map(), Option.none(), "iPhone"),
        () => "written",
      ),
    ],
    [
      Option.some("laptop Chrome auf macOS"),
      Option.none(),
      Option.some("laptop Chrome auf macOS"),
      Option.some("laptop Chrome auf macOS"),
      // A blank name isn't one.
      Option.none(),
      // The device doesn't know its session yet, or holds no notebook yet.
      Option.none(),
      Option.none(),
    ],
  );
});
