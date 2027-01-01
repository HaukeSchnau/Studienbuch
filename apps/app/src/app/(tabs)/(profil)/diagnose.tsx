import { DiagnosticsScreen } from "../../../features/diagnostics/DiagnosticsScreen.tsx";
import { ProfilePage } from "../../../features/profile/ProfilePage.tsx";

/** "Diagnose", behind Profil. */
export default function Diagnose() {
  return (
    <ProfilePage name="diagnose">
      <DiagnosticsScreen />
    </ProfilePage>
  );
}
