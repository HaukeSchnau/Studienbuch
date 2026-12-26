import { AddressScreen } from "../../../features/account/AddressScreen.tsx";
import { ProfilePage } from "../../../features/profile/ProfilePage.tsx";

/** "E-Mail-Adresse", behind Profil. */
export default function EMailAdresse() {
  return (
    <ProfilePage name="adresse">
      <AddressScreen />
    </ProfilePage>
  );
}
