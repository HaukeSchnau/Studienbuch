import { HeadingPress } from "@stu/ui/HeadingPress";
import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Frame } from "@stu/ui/Frame";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusComesBack } from "@stu/ui/useFocusComesBack";
import { useLayout } from "@stu/ui/useLayout";
import { useRowsInSteps } from "@stu/ui/useRowsInSteps";
import { useStableCallback } from "@stu/ui/useStableCallback";
import type { CivilTime } from "@stu/core";
import { type ComponentRef, useRef } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";

import { BlueNote } from "./BlueNote.tsx";
import { HomeworkItem } from "./HomeworkItem.ts";
import { HomeworkLine } from "./HomeworkLine.tsx";
import type { Lines } from "./Lines.ts";
import { HomeworkTitle } from "./HomeworkTitle.tsx";
import { type Feel, useHomeworkList } from "./useHomeworkList.tsx";

export interface HomeworkPanelProps {
  /** The notebook's homework, `undefined` while the device still reads it. */
  readonly homework: ReadonlyArray<HomeworkItem.Source> | undefined;
  /** The student has entered homework before, also one that is deleted by now. */
  readonly ever?: boolean | undefined;
  readonly today: CivilTime.PlainDate;
  /** Whether it is evening at the school (`HomeworkItem.isEvening`). */
  readonly evening: boolean;
  /**
   * The device has no key to the notebook. The panel says so, and the app's notice above the
   * screen offers to unlock.
   */
  readonly locked?: boolean;
  /** Marks a homework done, or opens it again. */
  readonly onToggle: (id: string, done: boolean) => void;
  readonly onFeel: Feel;
  readonly seen: Lines.Seen;
  /** Opens a homework's page. */
  readonly onOpen: (id: string) => void;
  /** The title: homework's own page. */
  readonly onAll: () => void;
  /** "+": a new homework. Absent while the notebook is locked. */
  readonly onAdd?: (() => void) | undefined;
  /** The app runs the panel to the screen's bottom. */
  readonly style?: StyleProp<ViewStyle>;
}

/**
 * The Übersicht's blue "Hausaufgaben" (D147): every open homework as a row to tick or swipe off, the
 * soonest first, and the sun once the last one is done. The title opens homework's own page.
 */
export function HomeworkPanel({
  homework,
  ever,
  today,
  evening,
  locked = false,
  onToggle,
  onFeel,
  seen,
  onOpen,
  onAll,
  onAdd,
  style,
}: HomeworkPanelProps) {
  const { color } = Theme.useTheme();
  const { width } = Frame.useFrame();
  // Beside another part, as on a wide screen, the panel is narrower than the window.
  const { layout, onLayout } = useLayout();

  const { lines, layer, onTick, onPass } = useHomeworkList({
    homework: locked ? undefined : homework,
    ever,
    today,
    scope: "open",
    onToggle,
    onFeel,
    seen,
  });

  const heading = useRef<ComponentRef<typeof View>>(null);
  const focusAfter = useStableCallback(() => heading.current);

  // A homework ticked on its own page has left this list by the time the page closes.
  const list = useFocusComesBack({
    visible: seen.visible,
    placeOf: (id) => HomeworkItem.placeAmongOpen(homework ?? [], id),
    last: focusAfter,
  });

  // A late Abitur year holds over a hundred open homework.
  const drawn = useRowsInSteps(lines.length);
  const open = locked ? 0 : (homework ?? []).filter((each) => each.doneOn === undefined).length;

  return (
    <View style={[styles.panel, { backgroundColor: color.panel }, style]}>
      <View ref={list} onLayout={onLayout} style={styles.column}>
        <View style={styles.head}>
          <HeadingPress
            ref={heading}
            label={open === 0 ? "Hausaufgaben" : `Hausaufgaben, ${String(open)} offen`}
            hint="Öffnet alle Hausaufgaben"
            onPress={onAll}
            style={styles.title}
          >
            <HomeworkTitle
              variant="title1"
              size={26}
              room={(layout?.width ?? width) - 2 * Tokens.layout.margin - Tokens.layout.minTarget}
              style={styles.name}
            />
            <Icon name="chevron" color={white} size={24} />
            {open === 0 ? null : (
              <Text variant="callout" weight="heavy" style={styles.white}>
                {open} offen
              </Text>
            )}
          </HeadingPress>
          {onAdd === undefined ? null : (
            <Press
              accessibilityRole="button"
              accessibilityLabel="Hausaufgabe hinzufügen"
              onPress={onAdd}
              style={styles.add}
            >
              <Icon name="plus" color={white} size={28} />
            </Press>
          )}
        </View>
        {locked ? (
          <BlueNote title={HomeworkItem.locked.title} text={HomeworkItem.locked.text} />
        ) : (
          lines
            .slice(0, drawn)
            .map(({ key, line, motion }) => (
              <HomeworkLine
                key={key}
                lineKey={key}
                line={line}
                motion={motion}
                today={today}
                headed={false}
                evening={evening}
                onTick={onTick}
                onPass={onPass}
                onOpen={onOpen}
                focusAfter={focusAfter}
              />
            ))
        )}
      </View>
      {layer}
    </View>
  );
}

const white = "#FFFFFF";

const styles = StyleSheet.create({
  panel: {
    borderTopLeftRadius: Tokens.radius.panel,
    borderTopRightRadius: Tokens.radius.panel,
    paddingTop: Tokens.space.lg,
    // Room below the last line for "Rückgängig", which floats over the panel's end.
    paddingBottom: Tokens.layout.minTarget + 2 * Tokens.space.lg,
    // As the last rows close, the panel stays one.
    minHeight: 340,
  },
  column: { width: "100%", maxWidth: Tokens.layout.contentMaxWidth, alignSelf: "center" },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: Tokens.layout.margin,
    // The plus's drawn edge stands on the margin, its target reaches past it.
    paddingRight: Tokens.layout.margin - Tokens.space.md,
  },
  title: {
    flexShrink: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    alignContent: "center",
    columnGap: Tokens.space.xs,
    minHeight: Tokens.layout.minTarget,
    borderRadius: Tokens.radius.cell,
  },
  name: { letterSpacing: -0.2 },
  white: { color: white },
  add: {
    width: Tokens.layout.minTarget,
    height: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
});
