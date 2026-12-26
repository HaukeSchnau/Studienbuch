import { Arrive } from "@stu/ui/Arrive";
import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Unfold } from "@stu/ui/Unfold";
import { StyleSheet, View } from "react-native";

import { FormProblem } from "../refusal/FormProblem.tsx";
import { HomeworkPhoto } from "./HomeworkPhoto.ts";
import { PhotoChoice, type PhotoChoiceProps } from "./PhotoChoice.tsx";
import { PhotoPrint } from "./PhotoPrint.tsx";
import { PhotoViewer, type PhotoViewerProps } from "./PhotoViewer.tsx";
import type { Feel } from "./useHomeworkList.tsx";
import { type Hand, useLifted } from "./useLifted.ts";
import { useNewcomers } from "./useNewcomers.ts";
import { usePhotoChoice } from "./usePhotoChoice.ts";

export interface PagePhotosProps {
  readonly photos: ReadonlyArray<HomeworkPhoto.Photo>;
  /** The subject's colour, for the paper clip. */
  readonly clip: string;
  /** A photo was chosen and is still being read. */
  readonly reading: boolean;
  /** Why the last one couldn't be added, as a sentence. */
  readonly problem?: string | undefined;
  /** Lets the student choose one. Absent where no more photo can be added. */
  readonly onChoose?: (() => void) | undefined;
  readonly ownCopy: PhotoChoiceProps["ownCopy"];
  readonly onRemove: (id: string) => void;
  /** Asks before a photo goes that nobody can pick up, because it isn't here. */
  readonly onRemoveUnseen: (id: string) => void;
  readonly hand: Hand;
  readonly insets: PhotoViewerProps["insets"];
  readonly onFeel: Feel;
}

/**
 * A homework's photos as prints on its sheet: one large, two side by side, more in two rows, the first
 * on a paper clip. A tap picks one up, and beside them is the place for another.
 */
export function PagePhotos({
  photos,
  clip,
  reading,
  problem,
  onChoose,
  ownCopy,
  onRemove,
  onRemoveUnseen,
  hand,
  insets,
  onFeel,
}: PagePhotosProps) {
  // The sheet keeps the light scheme's colours in the dark.
  const { color } = Theme.useTheme();
  const isNew = useNewcomers(photos.map((each) => each.id));
  const choice = usePhotoChoice(reading, onFeel);
  const { lifted, viewed, lift, putDown, print, from, pictures } = useLifted(photos, hand);
  const count = photos.length + (reading ? 1 : 0);
  const adds = onChoose !== undefined && !reading;

  // The last one still falls from the hand once its homework let it go.
  if (count === 0 && !adds && lifted === undefined) return null;

  const add = adds ? (
    <Press
      accessibilityRole="button"
      accessibilityLabel={count === 0 ? "Foto" : "Noch ein Foto"}
      aria-expanded={choice.open}
      onPress={choice.toggle}
      style={[styles.add, places[count]]}
    >
      <Icon name="camera" color={color.action} size={24} />
      {count === 0 || count === 2 ? (
        <Text variant="headline" weight="heavy" style={{ color: color.action }}>
          {count === 0 ? "Foto" : "Noch ein Foto"}
        </Text>
      ) : null}
    </Press>
  ) : null;

  const cell = count === 1 ? styles.one : styles.half;

  return (
    <View style={styles.photos}>
      <View style={[styles.grid, count === 0 ? null : styles.clipped]}>
        {photos.map((photo, index) => (
          <View key={photo.id} style={cell}>
            <Arrive from={isNew(photo.id) ? "print" : "here"} duration={isNew(photo.id) ? 480 : 1}>
              <PhotoPrint
                ref={print(photo.id)}
                photo={photo}
                label={HomeworkPhoto.name(index, photos.length)}
                turn={turns[index] ?? 0}
                clip={index === 0 ? clip : undefined}
                lifted={lifted === photo.id}
                onLift={() => {
                  onFeel("light");
                  lift(photo.id);
                }}
                onRemove={() => onRemoveUnseen(photo.id)}
              />
            </Arrive>
          </View>
        ))}
        {reading ? (
          <View style={cell}>
            <PhotoPrint photo={beingRead} label="Neues Foto" turn={turns[photos.length] ?? 0} />
          </View>
        ) : null}
        {add}
      </View>
      <Unfold open={choice.open && adds}>
        <View style={styles.choice}>
          <PhotoChoice onChoose={() => onChoose?.()} ownCopy={ownCopy} />
        </View>
      </Unfold>
      {problem === undefined ? null : <FormProblem problem={problem} />}
      {viewed === undefined ? null : (
        <PhotoViewer
          pictures={pictures}
          shown={viewed}
          onShow={lift}
          onClose={putDown}
          onRemove={onRemove}
          from={from}
          insets={insets}
          onFeel={onFeel}
        />
      )}
    </View>
  );
}

const beingRead: HomeworkPhoto.Photo = {
  id: "reading",
  width: 3,
  height: 4,
  picture: HomeworkPhoto.Picture.Loading({ offline: false }),
};

/** How each print lies, in degrees. */
const turns = [-1.2, 1, 0.8, -0.9];

const gap = Tokens.space.md;

const styles = StyleSheet.create({
  photos: { gap, marginTop: Tokens.space.sm },
  grid: { flexDirection: "row", flexWrap: "wrap", gap },
  // The clip stands over the first print's edge.
  clipped: { paddingTop: Tokens.space.lg },
  // By the sheet's width, which may stand beside the list on a wide screen: one photo takes all but
  // the place beside it, and what it leaves on a wide sheet.
  one: { flexGrow: 1000, flexBasis: 0, maxWidth: 340 },
  // Two fill a row, and a third one alone stays as large as they are.
  half: { width: "47%", flexGrow: 1, maxWidth: "49%" },
  add: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Tokens.space.sm,
    borderRadius: Tokens.space.md,
    backgroundColor: "rgba(37, 93, 202, 0.08)",
    boxShadow: "inset 0 0 0 2px rgba(37, 93, 202, 0.45)",
    cursor: "pointer",
  },
  pill: {
    minHeight: Tokens.layout.minTarget,
    paddingLeft: Tokens.space.md,
    paddingRight: Tokens.space.lg,
  },
  bar: { width: "100%", minHeight: 52 },
  beside: { flexGrow: 1, flexBasis: Tokens.layout.minTarget, alignSelf: "stretch" },
  choice: { paddingTop: Tokens.space.xs, paddingBottom: Tokens.space.sm },
});

/** The place for one more photo, by how many there are: alone, beside one, below two, the fourth. */
const places = [styles.pill, styles.beside, styles.bar, styles.half];
