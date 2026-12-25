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
const wrapper = (id: string, kind: keyof typeof Wrapper.kindByte, credentialId = "") =>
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
  });

const device = (id: string, current: boolean) =>
  Devices.Device.make({
    id,
    current,
    signedInAt: at("2026-08-14T08:00:00Z"),
    renewedAt: at("2026-12-06T08:00:00Z"),
  });

const passkey = (id: string, credentialId: string, provider: string | null) =>
  Api.Passkey.make({
    id,
    credentialId,
    aaguid: null,
    provider,
    deviceType: "multiDevice",
    backedUp: true,
    transports: ["internal"],
    createdAt: at("2026-10-03T08:00:00Z"),
    lastUsed: null,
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

const list = Api.List.make({
  devices: [device("iphone", false), device("ipad", true), device("laptop", false)],
  passkeys: [passkey("pk-own", "cred-own", null), passkey("pk-1pw", "cred-1pw", "1Password")],
  card: Api.Card.make({ signsIn: false, lastUsed: null }),
  added: added.map(([wrapperId, session]) => Api.Added.make({ wrapperId, session })),
  keys: Keys.State.make({
    records: [],
    wrappers: added.map(([, , listed]) => listed),
    renewal: false,
    staged: [],
    droppedCard: false,
  }),
  fresh: true,
});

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
        "Angemeldet am 14.08.2026 um 10:00, zuletzt aktiv am 06.12.2026 · öffnet dein Notizbuch",
        "Angemeldet am 14.08.2026 um 10:00, zuletzt aktiv am 06.12.2026 · öffnet dein Notizbuch",
      ],
      passkeys: [
        ["Passkey", ["own-ipad", "own-iphone", "own-replaced", "planted"]],
        ["Passkey · 1Password", ["thief"]],
      ],
      own: "Hinzugefügt am 03.10.2026 auf iPad · synchronisiert · öffnet dein Notizbuch",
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
        // The 1Password passkey still signs in, and opens the notebook again once used here.
        nothingTicked: {
          kept: ["ipad-device", "laptop-device", "own-ipad", "card"],
          reconnecting: ["pk-1pw"],
        },
      },
    );
  });

  it("drops what is ticked with the lost phone: another device, a passkey with every link, the card", () => {
    assert.deepStrictEqual(removing(["device:laptop", "passkey:pk-1pw", "card"]), {
      kept: ["ipad-device", "own-ipad"],
      reconnecting: [],
    });
  });

  it("counts a passkey as linked again only by a link the removal didn't list", () => {
    const relinked = (wrapper: string) => ({
      ...rows,
      passkeys: rows.passkeys.map((row) => ({ ...row, wrappers: [wrapper] })),
    });

    const lost = rows.passkeys.filter((row) => row.passkey === "pk-1pw");

    assert.deepStrictEqual(
      // The list from before the removal, the one after it, and the one after its next use.
      [rows, { ...rows, passkeys: [] }, relinked("new")].map((now) =>
        lost.map((row) => WaysIn.linkedAgain(row, now)),
      ),
      [[false], [false], [true]],
    );
  });

  it("says heute and gestern by Germany's calendar day, across the clock changes", () => {
    const lastUse = (renewed: string, now: string) =>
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
            droppedCard: false,
          }),
          fresh: true,
        }),
        names,
        at(now),
      ).devices[0]?.detail.replace(/^.*zuletzt aktiv /u, "");

    assert.deepStrictEqual(
      [
        // 00:30 on the Monday after the spring switch (29.03.), used on Sunday at 12:00.
        lastUse("2026-03-29T10:00:00Z", "2026-03-29T22:30:00Z"),
        // Midnight exactly, starting that Monday.
        lastUse("2026-03-29T10:00:00Z", "2026-03-29T22:00:00Z"),
        // 00:30 on the Monday after the autumn switch (25.10.), used on Sunday at 12:00. Minus 24
        // hours also lands on Sunday; the next row is the one the long Sunday breaks.
        lastUse("2026-10-25T11:00:00Z", "2026-10-25T23:30:00Z"),
        // 23:30 on that 25-hour Sunday, used on Saturday at 12:00.
        lastUse("2026-10-24T10:00:00Z", "2026-10-25T22:30:00Z"),
        // A normal day: today, yesterday, two days ago.
        lastUse("2026-12-11T07:00:00Z", "2026-12-11T12:00:00Z"),
        lastUse("2026-12-10T22:59:00Z", "2026-12-11T12:00:00Z"),
        lastUse("2026-12-09T22:59:00Z", "2026-12-11T12:00:00Z"),
        // Across the year.
        lastUse("2026-12-31T12:00:00Z", "2027-01-01T08:00:00Z"),
      ],
      ["gestern", "gestern", "gestern", "gestern", "heute", "gestern", "am 09.12.2026", "gestern"],
    );
  });

  // A device without the key sends no renewal, so it must not say that links are dropped.
  it("drops and reconnects nothing where the notebook is locked, and takes only device ticks there", () => {
    const keys = new Set(["device:laptop", "passkey:pk-1pw", "card"]);
    const locked = WaysIn.review(list, rows, "iphone", keys, true);
    const open = WaysIn.review(list, rows, "iphone", keys, false);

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
        open: [[...open.choice.sessions], [...open.choice.passkeys], open.choice.card, open.others],
        marked: open.marked.map((row) => row.key),
      },
      {
        locked: [["iphone", "laptop"], [], false, 0, 0, 1],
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

    const without = (
      left: Partial<Pick<Api.List, "card" | "passkeys">>,
      records: ReadonlyArray<AccountKey.Record> = [record],
    ) => {
      // A restore can take a card's wrapper and leave its login.
      const code = left.card === null || left.card === cardLoginOnly;

      const keys = Keys.State.make({
        records,
        wrappers: list.keys.wrappers.filter(
          ({ statement }) => !(code && statement.kind === Wrapper.kindByte.code),
        ),
        renewal: false,
        staged: [],
        droppedCard: false,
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
      noNotebookYet: without({ card: null, passkeys: signInOnly }, []),
      nothing: without({ card: null, passkeys: [] }, []),
    }).toEqual({
      cardThatOpens: "new-card",
      cardThatSignsIn: "card",
      cardThatOpensNoMore: "first-card",
      passkeyThatOpens: "passkey",
      passkeyThatSignsIn: "first-card",
      devicesOnly: "first-card",
      noNotebookYet: "passkey",
      nothing: "none",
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
