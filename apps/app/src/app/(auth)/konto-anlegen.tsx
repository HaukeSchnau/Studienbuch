import { CreateAccountScreen } from "../../features/account/CreateAccountScreen.tsx";
import { AuthShell } from "../../ui/AuthShell.tsx";

export default function Step() {
  return (
    <AuthShell>
      <CreateAccountScreen />
    </AuthShell>
  );
}
