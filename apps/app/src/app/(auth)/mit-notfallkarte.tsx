import { SignInScreen } from "../../features/account/SignInScreen.tsx";

/** "Willkommen zurück!" with the Notfallkarte picked, for a link that leads straight to it. */
export default function SignInWithCard() {
  return <SignInScreen start="card" />;
}
