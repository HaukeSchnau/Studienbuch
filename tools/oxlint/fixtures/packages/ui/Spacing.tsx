import { StyleSheet, View } from "react-native";

const Tokens = { space: { xxs: 2, sm: 8, lg: 16 }, layout: { cardPadding: 16 } } as const;

const marker = 40;

const nudged = 10;

const pulledBack = -12;

export const styles = StyleSheet.create({
  // oxlint-disable-next-line studienbuch/spacing-from-tokens -- fixture: a number for a token
  card: { padding: 20 },
  // oxlint-disable-next-line studienbuch/spacing-from-tokens -- fixture: a token nudged by a number
  row: { paddingHorizontal: Tokens.space.sm - 2 },
  // oxlint-disable-next-line studienbuch/spacing-from-tokens -- fixture: a negative number
  pulled: { marginTop: -12 },
  // oxlint-disable-next-line studienbuch/spacing-from-tokens -- fixture: a const that holds a number
  inset: { marginHorizontal: nudged },
  // oxlint-disable-next-line studienbuch/spacing-from-tokens -- fixture: a const that holds a negative number
  back: { marginTop: pulledBack },
  // oxlint-disable-next-line studienbuch/spacing-from-tokens -- fixture: one branch of a conditional
  either: { gap: marker > 30 ? 6 : Tokens.space.sm },
  // oxlint-disable-next-line studienbuch/spacing-from-tokens -- fixture: a number scaled after a nudge
  scaled: { rowGap: (Tokens.space.lg + 3) * 2 },

  tokens: { padding: Tokens.layout.cardPadding, gap: Tokens.space.sm, columnGap: 0 },
  derived: { paddingLeft: Tokens.layout.cardPadding + marker + Tokens.space.sm },
  halved: { marginLeft: -marker / 2, paddingVertical: Tokens.space.lg * 1.5 },
  hairline: { marginTop: 1, paddingBottom: 0.5 },
  guarded: {
    gap: (marker - 96 > 0 && Tokens.space.sm) || 0,
    rowGap: marker > 30 ? Tokens.space.lg : 0,
  },
  notSpacing: { width: 24, borderRadius: 12, top: 3 },
});

export function Inline() {
  return (
    <>
      {/* oxlint-disable-next-line studienbuch/spacing-from-tokens -- fixture: an inline style */}
      <View style={{ margin: 5 }} />
      <View style={{ margin: Tokens.space.xxs }} />
    </>
  );
}
