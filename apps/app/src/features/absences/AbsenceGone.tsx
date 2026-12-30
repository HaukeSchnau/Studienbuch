import { Button } from "@stu/ui/Button";
import { useRouter } from "expo-router";

import { Notice } from "../../ui/Notice.tsx";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";

/**
 * In place of an absence the device no longer holds. It names another device only as a guess: the server can
 * also have refused an absence that was noted here offline.
 */
export function AbsenceGone() {
  const router = useRouter();

  return (
    <Notice
      title="Diese Fehlzeit gibt es nicht mehr"
      text="Vielleicht wurde sie auf einem anderen Gerät gelöscht."
      action={
        <Button
          small
          kind="action"
          label="Alle Fehlzeiten"
          onPress={() => router.dismissTo(AbsencesRoutes.list)}
        />
      }
    />
  );
}
