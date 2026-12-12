import { Redirect } from "expo-router";

/** "Geräte" became part of "Geräte und Schlüssel"; an old link lands there. */
export default function Geraete() {
  return <Redirect href="/notizbuch-schluessel" />;
}
