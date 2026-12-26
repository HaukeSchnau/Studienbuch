import { DeleteAccountScreen } from "../../../features/account/DeleteAccountScreen.tsx";
import { ProfilePage } from "../../../features/profile/ProfilePage.tsx";

/** "Konto löschen", behind Profil. */
export default function KontoLoeschen() {
  return (
    <ProfilePage name="loeschen">
      <DeleteAccountScreen />
    </ProfilePage>
  );
}
