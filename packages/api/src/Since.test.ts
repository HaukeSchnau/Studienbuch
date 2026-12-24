import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";
import * as SchemaAST from "effect/SchemaAST";
import { Api } from "./Api.ts";
import { Since } from "./Since.ts";

const instruction =
  "An RPC can send an error or answer member the app one release back may not decode. Record " +
  "it in packages/api/src/Since.ts with the PR that adds it and what older apps do when they " +
  "get it.";

const flatten = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  SchemaAST.isUnion(ast) ? ast.types.flatMap(flatten) : [ast];

/** An error class's fields: a `Declaration` around its `Objects`. */
const fields = (ast: SchemaAST.AST) => {
  const objects = SchemaAST.isDeclaration(ast) ? ast.typeParameters[0] : ast;

  return objects !== undefined && SchemaAST.isObjects(objects) ? objects.propertySignatures : [];
};

const stringLiteral = (ast: SchemaAST.AST) =>
  SchemaAST.isLiteral(ast) && Predicate.isString(ast.literal) ? [ast.literal] : [];

const sorted = (keys: ReadonlyArray<string>) => Arr.sort(keys, Order.String);

type Request = typeof Api.Rpcs.requests extends ReadonlyMap<string, infer R> ? R : never;

/** The failure side of the schema the server encodes an RPC's answer with. */
const failures = (rpc: Request) => {
  const exit = Rpc.exitSchema(rpc).ast;

  return SchemaAST.isDeclaration(exit) ? exit.typeParameters[1] : undefined;
};

/** Each error member an RPC can send, with its string literal fields, read from the schemas. */
const members = (rpc: Request) =>
  flatten(failures(rpc) ?? SchemaAST.never).flatMap((error) => {
    const all = fields(error);
    const tagField = all.find((field) => field.name === "_tag");
    const tags = tagField === undefined ? [] : stringLiteral(tagField.type);

    return tags.map((tag) => ({
      tag,
      literalFields: all.flatMap((field) => {
        const options = flatten(field.type).filter(
          (option) => !SchemaAST.isUndefined(option) && !SchemaAST.isNull(option),
        );

        const literals = options.flatMap(stringLiteral);

        return field.name === "_tag" || literals.length !== options.length
          ? []
          : [[`${tag}.${String(field.name)}`, sorted(literals)] as const];
      }),
    }));
  });

/** An answer's options: absent and `null` dropped, an array read as its elements, a tuple not. */
const options = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  flatten(ast).flatMap((option) => {
    if (SchemaAST.isUndefined(option) || SchemaAST.isNull(option)) return [];

    if (!SchemaAST.isArrays(option)) return [option];

    return option.rest.length === 0 ? [] : [...option.elements, ...option.rest].flatMap(options);
  });

/**
 * The string literals and tagged members' tags among an answer's options. Beside any string, a
 * literal is no member: an old decoder takes it as a string.
 */
const names = (answer: ReadonlyArray<SchemaAST.AST>) =>
  answer.flatMap((option) => {
    if (!SchemaAST.isObjects(option)) {
      return answer.some(SchemaAST.isString) ? [] : stringLiteral(option);
    }

    const tag = option.propertySignatures.find((field) => field.name === "_tag");

    return tag === undefined ? [] : stringLiteral(tag.type);
  });

/** The encoded side, which an old client decodes: a stream's element, or the answer. */
const answer = (rpc: Request) =>
  SchemaAST.toEncoded(
    (RpcSchema.isStreamSchema(rpc.successSchema) ? rpc.successSchema.success : rpc.successSchema)
      .ast,
  );

/** The members an RPC's answer can carry, by `<rpc>` and by `<rpc>.<field>`. */
const positions = (rpc: Request) => {
  const answered = options(answer(rpc));

  const found = [
    [rpc._tag, names(answered)] as const,
    ...answered
      .filter(SchemaAST.isObjects)
      .flatMap((object) =>
        object.propertySignatures
          .filter((field) => field.name !== "_tag")
          .map(
            (field) => [`${rpc._tag}.${String(field.name)}`, names(options(field.type))] as const,
          ),
      ),
  ];

  return Arr.dedupe(found.map(([key]) => key)).flatMap((key) => {
    const members = Arr.dedupe(found.flatMap(([at, sent]) => (at === key ? sent : [])));

    return members.length === 0 ? [] : [[key, sorted(members)] as const];
  });
};

const requests = [...Api.Rpcs.requests.values()];

describe("Since", () => {
  it("records every error member each RPC sends", () => {
    const sent = requests.flatMap((rpc) => {
      const tags = members(rpc).map(({ tag }) => tag);

      return tags.length === 0 ? [] : [[rpc._tag, sorted(tags)] as const];
    });

    const recorded = Object.entries(Since.errors).map(
      ([rpc, tags]) => [rpc, sorted(Object.keys(tags))] as const,
    );

    expect(Object.fromEntries(sent), instruction).toEqual(Object.fromEntries(recorded));
  });

  it("records every literal of an error's string literal fields", () => {
    const sent = requests.flatMap((rpc) => members(rpc).flatMap((error) => error.literalFields));

    const recorded = Object.entries(Since.literals).map(
      ([field, literals]) => [field, sorted(Object.keys(literals))] as const,
    );

    expect(Object.fromEntries(sent), instruction).toEqual(Object.fromEntries(recorded));
  });

  it("records every member each RPC's answer can carry", () => {
    const sent = requests.flatMap(positions);

    const recorded = Object.entries(Since.answers).map(
      ([position, members]) => [position, sorted(Object.keys(members))] as const,
    );

    expect(Object.fromEntries(sent), instruction).toEqual(Object.fromEntries(recorded));
  });
});
