/**
 * The list's objects outside the database, sealed (ADR 0059): one per deletion under a random number,
 * and the marker that names them all. Whoever runs the bucket sees numbers, sizes and times, and can
 * take an object away but not write one, since that needs the encryption key too.
 *
 * ```text
 * object  = nonce(12) || AES-256-GCM(key, nonce, JSON, "stu.deletion-list.v1/" || its name)
 * names   = entries/<number>, marker
 * ```
 */
import { CryptoSuite } from "@stu/e2ee";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { S3 } from "../infra/blobs/S3.ts";

export * as DeletionStore from "./DeletionStore.ts";

/** The random number of a deletion, in the database and as its object's name. */
export const Id = Schema.String.check(Schema.isUUID());

/** An account, whole. */
export const Account = Schema.TaggedStruct("Account", {
  account: Schema.String,
  /** Whether it went with its school's end, which its devices then hear (`AccountDeletion.WhyEnded`). */
  schoolEnded: Schema.Boolean,
});

/** An account's part at one school, while the account stayed. */
export const Part = Schema.TaggedStruct("Part", { account: Schema.String, school: Schema.String });

/** An account's email address, taken off or replaced by another. */
export const Address = Schema.TaggedStruct("Address", { account: Schema.String });

/** A school that ended, with the day it signed its AVV, or null for one without. */
export const School = Schema.TaggedStruct("School", {
  school: Schema.String,
  avvSignedOn: Schema.NullOr(Schema.String),
});

/** What was deleted. It names no person and no address, only random ids and the school's. */
export const Entry = Schema.Union([Account, Part, Address, School]);

export type Entry = typeof Entry.Type;

const Listed = Schema.Struct({ at: Schema.DateTimeUtc, entry: Entry });

export type Listed = typeof Listed.Type;

/** Every entry the list should hold at `at`, with its time, so that a missing one shows. */
const Marker = Schema.Struct({
  at: Schema.DateTimeUtc,
  entries: Schema.Array(Schema.Struct({ id: Id, at: Schema.DateTimeUtc })),
});

export type Marker = typeof Marker.Type;

/** The object isn't one this server sealed under that name: another key, altered or moved. */
export class NotOurs extends Schema.TaggedError<NotOurs, { readonly brand: unique symbol }>()(
  "DeletionStore.NotOurs",
  {},
) {}

export interface Names {
  readonly ids: ReadonlySet<string>;
  /** Objects among the entries whose name is no number. */
  readonly strangers: number;
}

export interface Store {
  readonly put: (id: string, listed: Listed) => Effect.Effect<void, S3.Unavailable>;
  /** None once the object is gone. */
  readonly get: (id: string) => Effect.Effect<Option.Option<Listed>, S3.Unavailable | NotOurs>;
  readonly remove: (id: string) => Effect.Effect<void, S3.Unavailable>;
  /** What lies among the entries now, without reading any. */
  readonly names: Effect.Effect<Names, S3.Unavailable>;
  readonly mark: (marker: Marker) => Effect.Effect<void, S3.Unavailable>;
  readonly marker: Effect.Effect<Option.Option<Marker>, S3.Unavailable | NotOurs>;
}

/** `None` on a server without the list's keys: deletions wait in the database until it has them. */
export class Service extends Context.Service<Service, Option.Option<Store>>()(
  "@stu/server/restore/DeletionStore/Service",
) {}

const nonceLength = 12;
const folder = "entries/";
const markerName = "marker";
const utf8 = new TextEncoder();
const text = new TextDecoder();
const isId = Schema.is(Id);

/** The list over `objects`, sealed with the 32 bytes of `key`. */
export const make = Effect.fn("DeletionStore.make")(function* (
  objects: S3.Objects,
  key: Redacted.Redacted<Uint8Array>,
) {
  const suite = yield* CryptoSuite.Service;
  const aad = (name: string) => utf8.encode(`stu.deletion-list.v1/${name}`);

  /** Values of `schema` as sealed objects. The name is bound in, so none passes for another. */
  const sealed = <S extends Schema.Codec<unknown, unknown>>(schema: S) => {
    const json = Schema.fromJsonString(Schema.toCodecJson(schema));
    const encode = Schema.encodeEffect(json);
    const decode = Schema.decodeUnknownEffect(json);

    return {
      put: Effect.fnUntraced(function* (name: string, value: S["Type"]) {
        const nonce = yield* suite.randomBytes(nonceLength);
        const plain = utf8.encode(yield* Effect.orDie(encode(value)));
        const ct = yield* suite.aead.seal(Redacted.value(key), nonce, plain, aad(name));
        const body = new Uint8Array(nonceLength + ct.length);
        body.set(nonce);
        body.set(ct, nonceLength);

        yield* objects.put(name, body, Hex.encode(yield* suite.sha256(body)));
      }),
      get: Effect.fnUntraced(function* (name: string) {
        const body = yield* objects.get(name);

        if (Option.isNone(body)) return Option.none<S["Type"]>();

        const nonce = body.value.subarray(0, nonceLength);
        const ct = body.value.subarray(nonceLength);

        return Option.some(
          yield* suite.aead.open(Redacted.value(key), nonce, ct, aad(name)).pipe(
            Effect.flatMap((plain) => decode(text.decode(plain))),
            // Neither failure's text may reach a log: it could hold the entry.
            Effect.mapError(() => NotOurs.make()),
          ),
        );
      }),
    };
  };

  const entries = sealed(Listed);
  const markers = sealed(Marker);

  return {
    put: (id, listed) => entries.put(`${folder}${id}`, listed),
    get: (id) => entries.get(`${folder}${id}`),
    // Nobody writes an entry's name again, so a deletion that lands late takes nothing.
    remove: (id) => Effect.retry(objects.remove(`${folder}${id}`), { times: 2 }),
    names: objects.list(folder).pipe(
      Stream.map(({ key }) => key.slice(folder.length)),
      Stream.runCollect,
      Effect.map((names) => {
        const ids = new Set(names.filter(isId));

        return { ids, strangers: names.length - ids.size };
      }),
    ),
    mark: (marker) => markers.put(markerName, marker),
    marker: markers.get(markerName),
  } satisfies Store;
});

/** 32 random bytes in base64, as fleet's setup makes them. */
const Key = Schema.Uint8ArrayFromBase64.check(
  Schema.makeFilter((bytes) => bytes.length === 32 || "the key needs 32 bytes"),
);

/** Without all three the list is off, because a host has the bucket's settings before its secrets. */
const keys = Config.all({
  accessKeyId: Config.String("DELETIONS_S3_ACCESS_KEY_ID"),
  secretAccessKey: Config.Redacted("DELETIONS_S3_SECRET_ACCESS_KEY"),
  encryptionKey: Config.schema(Schema.Redacted(Key), "DELETIONS_ENCRYPTION_KEY"),
});

/** With the keys, each of these is needed. */
const settings = Config.all({
  endpoint: Config.URL("DELETIONS_S3_ENDPOINT"),
  region: Config.String("DELETIONS_S3_REGION"),
  bucket: Config.String("DELETIONS_S3_BUCKET"),
});

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const held = yield* Config.option(keys);

    if (Option.isNone(held)) return Option.none();

    const { encryptionKey, ...access } = held.value;
    const objects = yield* S3.make({ ...(yield* settings), ...access });

    return Option.some(yield* make(objects, encryptionKey));
  }),
).pipe(Layer.provide([FetchHttpClient.layer, CryptoSuite.layer]));
