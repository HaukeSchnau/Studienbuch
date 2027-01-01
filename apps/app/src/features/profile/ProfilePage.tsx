import { useRouter } from "expo-router";
import type { ReactNode } from "react";

import { OnSecondPage } from "../../ui/OnSecondPage.ts";
import { beside, useLeadsBeside } from "../../ui/useSecond.ts";
import { ProfilePages } from "./ProfilePages.ts";

/** A page behind Profil on its own address. Where two pages fit, it leads to Profil with it beside. */
export function ProfilePage({
  name,
  children,
}: {
  readonly name: ProfilePages.Name;
  readonly children: ReactNode;
}) {
  const router = useRouter();

  const stay = useLeadsBeside(true, () =>
    router.dismissTo({ pathname: "/profil", params: beside(ProfilePages.param, name) }),
  );

  return <OnSecondPage.Own value={stay}>{children}</OnSecondPage.Own>;
}
