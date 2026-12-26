import { AboutScreen } from "../../../features/profile/AboutScreen.tsx";
import { ProfilePage } from "../../../features/profile/ProfilePage.tsx";

/** "Über die App", behind Profil. */
export default function Ueber() {
  return (
    <ProfilePage name="ueber">
      <AboutScreen />
    </ProfilePage>
  );
}
