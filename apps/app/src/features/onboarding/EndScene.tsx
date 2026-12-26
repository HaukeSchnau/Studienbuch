import { DayArt } from "@stu/domain-ui/timetable/DayArt";
import { Arrive } from "@stu/ui/Arrive";
import { Button } from "@stu/ui/Button";
import { Drawing } from "@stu/ui/Drawing";
import { useConfetti } from "@stu/ui/useConfetti";
import { useStableCallback } from "@stu/ui/useStableCallback";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { useAtom } from "@effect/atom-react";
import { type ComponentRef, useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { Scene } from "../../ui/Scene.tsx";

/** What the end of the first start shows: whose notebook it is, and the stickers of its subjects. */
export interface Ending {
  readonly name: string;
  readonly arts: ReadonlyArray<string>;
}

const ending = Atom.family((_accountId: string) => Atom.make(Option.none<Ending>()));

/**
 * The end of an account's first start that just finished. The gate holds it in memory, so after a
 * restart the app opens, and signing out forgets the name. It is set before the answers are saved,
 * because the gate moves on as soon as it reads them.
 */
export const useEnding = (accountId: string) => useAtom(ending(accountId));

/** How many stickers fit round the backpack. */
export const around = 7;

/** "Fertig, Mia!": the subjects jump out round the packed backpack, and the student opens the app. */
export function EndScene({
  name,
  arts,
  onOpen,
}: Ending & {
  readonly onOpen: () => void;
}) {
  const haptic = useHaptics();
  const party = useParty();

  return (
    <View style={styles.fill}>
      <Scene
        step="end"
        walks={false}
        title={`Fertig, ${name}!`}
        // Legal's words (24.12.2026).
        lead="Dein Stundenplan ist drin. Deine Noten, Hausaufgaben und Fehlzeiten kannst nur du lesen, auf deinen Geräten."
        action={
          <Button
            large
            block
            label="Studienbuch öffnen"
            onPress={() => {
              haptic("firm");
              onOpen();
            }}
          />
        }
      >
        <View aria-hidden style={styles.pack}>
          <View ref={party.from} style={styles.bag}>
            <Arrive from="popped" duration={460} delay={120}>
              <Drawing xml={DayArt.bag} size={bag} />
            </Arrive>
          </View>
          {arts.map((art, index) => (
            <Arrive
              key={art}
              from="popped"
              duration={480}
              delay={420 + index * 80}
              style={[styles.sticker, placeOf(index, arts.length)]}
            >
              <Drawing xml={art} size={sticker} />
            </Arrive>
          ))}
        </View>
      </Scene>
      {party.layer}
    </View>
  );
}

/** The confetti of the end, thrown once from the middle of `from` when the last sticker is out. */
export function useParty() {
  const { burst, layer } = useConfetti();
  const haptic = useHaptics();
  const from = useRef<ComponentRef<typeof View>>(null);

  const start = useStableCallback(() => {
    haptic("success");
    burst(from, { colors: papers, count: 60, power: 1.3 });
  });

  useEffect(() => {
    const timer = setTimeout(start, 900);

    return () => clearTimeout(timer);
  }, [start]);

  return { from, layer };
}

const papers = ["#FFC531", "#FFFFFF", "#3B7FD9", "#FF6B57", "#C9F2BC"];

const bag = 196;

const sticker = 60;

/** The `index`th of `count` places on an arc over the backpack, from its lower left to its lower right. */
const placeOf = (index: number, count: number) => {
  const turn = count === 1 ? -90 : -205 + (index * 230) / (count - 1);
  const angle = (turn * Math.PI) / 180;

  return {
    left: `${50 + Math.cos(angle) * 41}%`,
    top: arc.middle + Math.sin(angle) * arc.high - sticker / 2,
  } as const;
};

/** From the top of the scene's picture to the backpack's middle, and from there to the arc's top. */
const arc = { middle: 158, high: 128 };

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pack: {
    alignSelf: "center",
    alignItems: "center",
    width: "100%",
    maxWidth: 344,
    height: arc.middle + bag / 2,
  },
  bag: { position: "absolute", top: arc.middle - bag / 2 },
  sticker: { position: "absolute", marginLeft: -sticker / 2 },
});
