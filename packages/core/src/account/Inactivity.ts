/**
 * D97 Q6: an account that no device signed in to or synced for 13 months is deleted, and warned 30
 * days before. The server counts from the day it last saw the account, a device from the day of its
 * own last pull; both count in `School.defaultTimeZone`, since an account belongs to no one school.
 */
import * as Option from "effect/Option";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { School } from "../school/School.ts";

export * as Inactivity from "./Inactivity.ts";

/** How long an account stays without a sign-in or a sync. */
export const months = 13;

/** How many days before its deletion an account is warned. */
export const warningDays = 30;

/** The date at an instant, as the server dates an account's last day and a device its last pull. */
export const dateAt = (epochMillis: number): CivilTime.PlainDate =>
  School.today(undefined, epochMillis);

/** The day an account goes whose last sign-in or sync was on `lastDay`. */
export const deletionDay = (lastDay: CivilTime.PlainDate): CivilTime.PlainDate =>
  CivilTime.addMonths(lastDay, months);

/** The first day the warning shows for a deletion on `deletion`. */
export const warningDay = (deletion: CivilTime.PlainDate): CivilTime.PlainDate =>
  CivilTime.addDays(deletion, -warningDays);

/** The warning a device shows on `today` for its last pull on `lastDay`. */
export interface Notice {
  readonly lastDay: CivilTime.PlainDate;
  readonly deletion: CivilTime.PlainDate;
  /** The deletion day is over, so the account is gone unless another device kept it. */
  readonly passed: boolean;
}

/**
 * Nothing before the warning day, then the coming deletion, and from the day after it that it
 * passed: the server deletes during its day.
 */
export const notice = (
  lastDay: CivilTime.PlainDate,
  today: CivilTime.PlainDate,
): Option.Option<Notice> => {
  const deletion = deletionDay(lastDay);

  return CivilTime.order(today, warningDay(deletion)) < 0
    ? Option.none()
    : Option.some({ lastDay, deletion, passed: CivilTime.order(today, deletion) > 0 });
};
