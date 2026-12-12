import { Accounts } from "@stu/api/Accounts";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { useEffect } from "react";

import { ServerOrigin } from "../api/ServerOrigin.ts";

// A public computer forgets its session with the tab, and the server would keep it, and the device
// wrapper bound to it, for 90 days (ADR 0045). Better Auth's `/sign-out` takes the session only as
// a bearer header, which `sendBeacon` can't send; a `keepalive` fetch outlives the page, and must
// start inside the handler. If it never arrives, the session stays listed in "Geräte".

/**
 * Ends the session of `token` on the server whenever the page goes, while it's `Some`. A page the
 * browser keeps for back and forward goes hidden and reloads when it comes back, so Back shows
 * nothing of the account, even if the leave warning asks first and someone cancels the reload.
 */
export function useSignOutOnLeave(token: Option.Option<Redacted.Redacted>) {
  const bearer = Option.getOrUndefined(Option.map(token, Redacted.value));

  useEffect(() => {
    const origin = Option.getOrUndefined(ServerOrigin.origin);

    if (bearer === undefined || origin === undefined) return;

    const leave = (event: PageTransitionEvent) => {
      if (event.persisted) document.documentElement.style.visibility = "hidden";

      fetch(new URL(`${Accounts.path}/sign-out`, origin), {
        method: "POST",
        keepalive: true,
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
        body: "{}",
      }).catch(() => undefined);
    };

    const back = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };

    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", back);

    return () => {
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", back);
    };
  }, [bearer]);
}
