import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { TickBox } from "@stu/ui/TickBox";
import { Tokens } from "@stu/ui/Tokens";
import { useKeptFocus } from "@stu/ui/useKeptFocus";
import { useLargeText } from "@stu/ui/useLargeText";
import { StyleSheet, View } from "react-native";

import { StatusSticker } from "../status/StatusSticker.tsx";
import type { HomeworkItem } from "./HomeworkItem.ts";
import { HomeworkName } from "./HomeworkName.tsx";
import type { From } from "./useHomeworkList.tsx";

export interface HomeworkRowProps {
  readonly item: HomeworkItem.Item;
  /** Its box was tapped, with the box to throw confetti from. */
  readonly onTick: (item: HomeworkItem.Item, from: From) => void;
  readonly onOpen: (id: string) => void;
  /** Draws the hairline above the row, which the first row of a part leaves out. */
  readonly divided: boolean;
}

/**
 * One homework on a lesson's sheet: the box, what to do and when it is due, as on homework's blue
 * page but without the subject, which the sheet names. The box ticks it done; the rest opens it.
 */
export function HomeworkRow({ item, onTick, onOpen, divided }: HomeworkRowProps) {
  const { color } = Theme.useTheme();
  const { control, item: row } = useKeptFocus(item.id);
  const large = useLargeText();

  return (
    <View
      ref={row}
      style={[
        styles.row,
        large ? styles.stacked : null,
        divided ? { borderTopWidth: 1, borderColor: color.hairline } : null,
      ]}
    >
      <View style={large ? null : styles.tall}>
        <TickBox
          checked={item.done}
          onChange={() => onTick(item, control.ref)}
          label={`${item.subject}: ${item.title}`}
          color={color.ink}
          size={box}
          fills={!large}
          kept={control}
        />
      </View>
      <Press
        accessibilityRole="button"
        accessibilityLabel={`${item.subject}: ${item.title}, ${item.due}`}
        onPress={() => onOpen(item.id)}
        style={[styles.open, large ? styles.under : null]}
      >
        <HomeworkName
          struck={item.done}
          pen={color.inkSoft}
          style={{ color: item.dimmed ? color.inkSoft : color.ink }}
        >
          {item.title}
        </HomeworkName>
        <View style={styles.due}>
          <Text
            variant="subhead"
            weight={item.overdue ? "heavy" : "bold"}
            style={{ color: item.overdue ? color.danger : color.inkSoft }}
          >
            {item.due}
          </Text>
          {item.waiting ? (
            <View style={[styles.waiting, { backgroundColor: color.warningTint }]}>
              <StatusSticker status="waiting" size={18} />
              <Text variant="footnote" weight="semibold" style={{ color: color.warning }}>
                Wartet auf Netz
              </Text>
            </View>
          ) : null}
        </View>
      </Press>
    </View>
  );
}

const box = 34;

const styles = StyleSheet.create({
  // The drawn box, not the square around it, stands on the sheet's margin.
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    marginLeft: -Tokens.space.xs,
  },
  // At large text the words take the whole width below the box.
  stacked: { flexDirection: "column", alignItems: "flex-start", gap: 0 },
  tall: { flexDirection: "row", alignSelf: "stretch" },
  open: {
    flex: 1,
    minHeight: Tokens.layout.minTarget,
    justifyContent: "center",
    paddingVertical: Tokens.space.sm,
    // Air for a title that just fits, before the sheet's margin.
    paddingRight: Tokens.space.md,
    borderRadius: Tokens.radius.cell,
    cursor: "pointer",
  },
  under: { flexGrow: 0, flexShrink: 0, flexBasis: "auto", alignSelf: "stretch", paddingTop: 0 },
  due: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: Tokens.space.sm },
  waiting: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.xxs,
    borderRadius: Tokens.radius.pill,
    paddingHorizontal: Tokens.space.sm,
    paddingVertical: Tokens.space.xxs,
  },
});
