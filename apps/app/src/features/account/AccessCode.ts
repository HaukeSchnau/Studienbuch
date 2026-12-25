import { Access } from "@stu/api/Access";
import * as AtomRpc from "effect/reactivity/AtomRpc";

import { ApiProtocol } from "../../infra/api/ApiProtocol.ts";

// The school's access code on "Willkommen": `Access.redeem` checks it and answers a reservation for
// the sign-up that follows, with the school's name. Redeeming holds none of the code's uses.

export * as AccessCode from "./AccessCode.ts";

class Client extends AtomRpc.Service<Client>()("AccessCode.Client", {
  group: Access.Rpcs,
  protocol: ApiProtocol.layer,
}) {}

/** Checks the code and answers the sign-up's reservation, which names the school. */
export const redeem = Client.mutation("Access.redeem");

/** Why a code didn't open the way, in words the screen shows. */
export type Reason = "unavailable" | "rate-limited" | "busy" | "offline";

// After the old web's sentences (legacy-2026-10 apps/web/src/features/auth/messages.ts).
export const sentence: Record<Reason, string> = {
  unavailable: "Dieser Zugangscode passt nicht. Er ist unbekannt, abgelaufen oder schon eingelöst.",
  "rate-limited":
    "Das waren zu viele Versuche hintereinander. Versuch es in einer Viertelstunde noch einmal.",
  busy: "Unser Server hat gerade sehr viel zu tun. Dein Zugangscode gilt weiter. Versuch es gleich noch einmal.",
  offline:
    "Studienbuch erreicht den Server gerade nicht. Prüf dein Internet und versuch es gleich noch einmal.",
};

/** The reason for a failed redemption. A server that couldn't be reached or read is `offline`. */
export const reasonOf = (error: { readonly _tag: string }): Reason =>
  error._tag === "Access.CodeUnavailable"
    ? "unavailable"
    : error._tag === "Access.RateLimited"
      ? "rate-limited"
      : error._tag === "Busy.TryAgain"
        ? "busy"
        : "offline";

/** What "Konto erstellen" says under its title: "Demoschule am Wiesengrund, Schülerzugang". */
export const describe = (reservation: Pick<Access.Reservation, "schoolName" | "kind">) =>
  `${reservation.schoolName}, ${reservation.kind === "student" ? "Schülerzugang" : "Zugang"}`;
