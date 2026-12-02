export function Footer() {
  return (
    <footer>
      {/* oxlint-disable-next-line studienbuch/no-native-title-tooltip -- fixture: a hint only a mouse sees */}
      <span title="Zuletzt aktualisiert">Stand</span>
      <iframe title="Stundenplan" src="/plan" sandbox="" />
    </footer>
  );
}
