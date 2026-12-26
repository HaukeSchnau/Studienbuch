import { DayArt } from "@stu/domain-ui/timetable/DayArt";
import { Frame } from "@stu/ui/Frame";
import { Arrive } from "@stu/ui/Arrive";
import { Drawing } from "@stu/ui/Drawing";
import { Heading } from "@stu/ui/Heading";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import { Turn } from "@stu/ui/Turn";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import * as Redacted from "effect/Redacted";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { Walk } from "../../ui/Walk.ts";
import { CardBack, cardRed, cardStyles } from "./RecoveryCard.tsx";

// A new Notfallkarte with its two sides (D147): what it is for on the front, the code and the warnings
// on the back. The sentences are legal's, word for word (25.12.2026).

/** What the card opens: an account with an email address signs in with that instead. */
export type Opens = "account" | "notebook";

const purpose: Record<Opens, string> = {
  account: "Mit diesem Code kommst du auf einem neuen Gerät in dein Konto und an deine Einträge.",
  notebook: "Mit diesem Code kommst du auf einem neuen Gerät an deine Einträge.",
};

/**
 * The card with both its sides. It comes out of the backpack and turns to its code once by itself,
 * then with the finger, or with the button under it, for everybody.
 */
export function TurningCard({
  text,
  opens,
  seen,
}: {
  readonly text: Redacted.Redacted;
  readonly opens: Opens;
  /** The student has seen this card come out, so it lies there with its code up. */
  readonly seen: boolean;
}) {
  const haptic = useHaptics();
  const wait = Walk.useTurn();
  const { turned, turn } = useCardTurn(seen, wait);

  const to = (next: boolean) => {
    haptic("light");
    turn(next);
  };

  return (
    <View>
      <Arrive from={seen ? "here" : "pack"} duration={620} delay={seen ? 0 : 240 + wait}>
        <Turn
          turned={turned}
          onTurn={to}
          front={<CardFront opens={opens} />}
          back={
            <CardBack>
              <CardGroups text={text} />
            </CardBack>
          }
        />
      </Arrive>
      <View style={styles.centred}>
        <Link tone="sky" label="Karte umdrehen" onPress={() => to(!turned)} />
      </View>
    </View>
  );
}

/** Long enough to see the front once the card has come out of the backpack, in ms. */
const showsFront = 1150;

/**
 * Which side of a card is up. A new card turns to its code once by itself; with reduced motion it lies
 * there with its code up from the start.
 */
export function useCardTurn(seen: boolean, wait: number) {
  const still = useReducedMotion();
  const [turned, turn] = useState(seen || still);

  useEffect(() => {
    if (seen || still) return;

    const timer = setTimeout(() => turn(true), showsFront + wait);

    return () => clearTimeout(timer);
  }, [seen, still, wait]);

  return { turned, turn };
}

/** Between two groups: four stand in a row on screens from 320 points on. */
export function useGroupGap() {
  const { width } = Frame.useFrame();

  return {
    columnGap: width < 360 ? Tokens.space.sm : width < 390 ? Tokens.space.lg : Tokens.space.xl,
  };
}

/** What the card is for. */
export function CardFront({ opens }: { readonly opens: Opens }) {
  return (
    <View style={[cardStyles.side, styles.front]}>
      <Heading variant="title1" weight="black" style={styles.white}>
        Notfallkarte
      </Heading>
      <Text variant="headline" weight="bold" style={[styles.purpose, styles.white]}>
        {purpose[opens]}
      </Text>
      <View style={styles.backpack}>
        <Drawing xml={DayArt.bag} size={104} />
      </View>
    </View>
  );
}

/**
 * The code as its seven groups of four, which wrap between groups and never inside one, however wide
 * the phone's monospaced font is. Screen readers read the groups one by one.
 */
function CardGroups({ text }: { readonly text: Redacted.Redacted }) {
  const groups = Redacted.value(text).split("-");
  const gap = useGroupGap();

  return (
    <View
      accessible
      accessibilityLabel={`Code: ${groups.join(", ")}`}
      style={[cardStyles.groups, gap]}
    >
      {groups.map((group, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- a group's place in the code is its identity, and two groups can read alike.
        <Text key={index} variant="title2" weight="heavy" selectable style={cardStyles.code}>
          {group}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  centred: { alignItems: "center" },
  front: {
    backgroundColor: cardRed,
    paddingHorizontal: Tokens.space.lg + Tokens.space.xs,
    paddingVertical: Tokens.space.lg,
    overflow: "hidden",
    boxShadow: "0 18px 30px -14px rgba(10, 40, 10, 0.5)",
  },
  white: { color: "#FFFFFF" },
  // Beside the backpack, not over it.
  purpose: { marginTop: Tokens.space.xs, marginRight: Tokens.space.xxxl + Tokens.space.xxl },
  backpack: { position: "absolute", right: 6, bottom: -10, transform: [{ rotate: "-7deg" }] },
});
