import { SignUpScreen } from "../../features/account/SignUpScreen.tsx";
import { AuthShell } from "../../ui/AuthShell.tsx";

export default function Step() {
  return (
    <AuthShell>
      <SignUpScreen />
    </AuthShell>
  );
}
