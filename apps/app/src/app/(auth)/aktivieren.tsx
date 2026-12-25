import { WelcomeScreen } from "../../features/account/WelcomeScreen.tsx";
import { AuthShell } from "../../ui/AuthShell.tsx";

export default function Step() {
  return (
    <AuthShell>
      <WelcomeScreen />
    </AuthShell>
  );
}
