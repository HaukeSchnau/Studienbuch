/**
 * What an operator does from the console, through the `Dev` RPCs that call the same server code:
 * lock and unlock a run's student, and record, cancel and carry out a run school's exit.
 */
import type { Dev } from "@stu/api/Dev";
import * as Effect from "effect/Effect";
import type { Page } from "playwright/test";
import { Device } from "../device/Device.ts";
import { RunSchool } from "../school/RunSchool.ts";

export * as Operator from "./Operator.ts";

/** Locks the account `page`'s device is signed in to, as `accounts lock`. Answers its id. */
export const lock = async (page: Page): Promise<string> => {
  const { account } = await RunSchool.call(await Device.session(page), (client) =>
    client["Dev.lock"](),
  );

  return account;
};

/**
 * `accounts unlock`, or with `only` `accounts unlock --only`. Answers "unlocked", or the refusal's
 * tag, such as `Dev.NotItsWay` for a way the account lacks.
 */
export const unlock = (account: string, only?: typeof Dev.Way.Type) =>
  RunSchool.asPersona((client) =>
    client["Dev.unlock"]({ account, only }).pipe(
      Effect.as("unlocked"),
      Effect.catch((error) => Effect.succeed(error._tag)),
    ),
  );

/** `school exit record`, with the deletion due today. */
export const recordExit = (school: Dev.School) =>
  RunSchool.asPersona((client) => client["Dev.recordExit"]({ school: school.id }));

/** `school exit cancel`. */
export const cancelExit = (school: Dev.School) =>
  RunSchool.asPersona((client) => client["Dev.cancelExit"]({ school: school.id }));

/** `school exit delete --confirm`, after `recordExit`. */
export const deleteSchool = (school: Dev.School) =>
  RunSchool.asPersona((client) => client["Dev.deleteSchool"]({ school: school.id }));
