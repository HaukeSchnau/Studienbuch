import { Accounts } from "@stu/api/Accounts";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { useEffect } from "react";

import { ServerOrigin } from "../api/ServerOrigin.ts";

// A public computer forgets its session with the tab, and the server would keep it, and the device
// wrapper bound to it, for 90 days (ADR 0045). Better Auth's `/sign-out` takes the session only as
// a bearer header, which `sendBeacon` can't send; a `keepalive` fetch outlives the page, and must
// start inside the handler. If it never arrives, the session stays listed in "Geräte".

/** Ends the session of `token` on the server once this tab goes for good, while it's `Some`. */
export function useSignOutOnLeave(token: Option.Option<Redacted.Redacted>) {
  const bearer = Option.getOrUndefined(Option.map(token, Redacted.value));

  useEffect(() => {
    const origin = Option.getOrUndefined(ServerOrigin.origin);

    if (bearer === undefined || origin === undefined) return;

    const leave = (event: PageTransitionEvent) => {
      // Kept for back and forward, so the page and its session may come back.
      if (event.persisted) return;

      fetch(new URL(`${Accounts.path}/sign-out`, origin), {
        method: "POST",
        keepalive: true,
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
        body: "{}",
      }).catch(() => undefined);
    };

    window.addEventListener("pagehide", leave);

    return () => window.removeEventListener("pagehide", leave);
  }, [bearer]);
}
