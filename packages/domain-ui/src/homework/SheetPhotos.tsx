import { Arrive } from "@stu/ui/Arrive";
import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Shine } from "@stu/ui/Shine";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Unfold } from "@stu/ui/Unfold";
import { Image, StyleSheet, View } from "react-native";

import { FormProblem } from "../refusal/FormProblem.tsx";
import { HomeworkPhoto } from "./HomeworkPhoto.ts";
import { PhotoChoice, type PhotoChoiceProps } from "./PhotoChoice.tsx";
import type { Feel } from "./useHomeworkList.tsx";
import { useNewcomers } from "./useNewcomers.ts";
import type { usePhotoChoice } from "./usePhotoChoice.ts";

export interface SheetPhotosProps {
  readonly photos: ReadonlyArray<HomeworkPhoto.Photo>;
  /** One was chosen and is still being read. */
  readonly reading: boolean;
  /** Why the last one couldn't be added, as a sentence. */
  readonly problem?: string | undefined;
  /** Lets the student choose one. Absent where no more photo can be added. */
  readonly onChoose?: (() => void) | undefined;
  readonly ownCopy: PhotoChoiceProps["ownCopy"];
  readonly onRemove: (id: string) => void;
}

/** The photos in the sheet for a new homework: small prints, each with a way out, and the way to more. */
export function SheetPhotos({
  photos,
  reading,
  problem,
  onChoose,
  ownCopy,
  onRemove,
  choice,
  onFeel,
}: SheetPhotosProps & {
  readonly choice: ReturnType<typeof usePhotoChoice>;
  readonly onFeel: Feel;
}) {
  const { color } = Theme.useTheme();
  const isNew = useNewcomers(photos.map((each) => each.id));
  const adds = onChoose !== undefined && !reading;
  const some = photos.length > 0 || reading;

  return (
    <View>
      <Unfold open={some}>
        <View style={styles.prints}>
          {photos.map((photo, index) => {
            const label = HomeworkPhoto.name(index, photos.length);

            return (
              <Arrive
                key={photo.id}
                from={isNew(photo.id) ? "print" : "here"}
                duration={isNew(photo.id) ? 520 : 1}
                style={styles.cell}
              >
                <View style={[styles.print, { transform: [{ rotate: turns[index] ?? "0deg" }] }]}>
                  <Small photo={photo} label={label} />
                </View>
                <Press
                  accessibilityRole="button"
                  accessibilityLabel={`${label} entfernen`}
                  onPress={() => {
                    onFeel("firm");
                    onRemove(photo.id);
                  }}
                  style={styles.out}
                >
                  <View style={styles.cross}>
                    <Icon name="cross" color="#FFFFFF" size={16} />
                  </View>
                </Press>
              </Arrive>
            );
          })}
          {reading ? (
            <View style={styles.cell}>
              <View
                accessible
                accessibilityLabel={HomeworkPhoto.sentences.loading}
                style={[styles.print, styles.empty]}
              >
                <Shine />
              </View>
            </View>
          ) : null}
          {adds && some ? (
            <Press
              accessibilityRole="button"
              accessibilityLabel="Noch ein Foto"
              aria-expanded={choice.open}
              onPress={choice.toggle}
              style={[
                styles.cell,
                styles.more,
                { backgroundColor: color.actionTint, boxShadow: `inset 0 0 0 2px ${color.action}` },
              ]}
            >
              <Icon name="camera" color={color.action} size={24} />
            </Press>
          ) : null}
        </View>
      </Unfold>
      <Unfold open={choice.open && adds}>
        <View style={styles.choice}>
          <PhotoChoice onChoose={() => onChoose?.()} ownCopy={ownCopy} />
        </View>
      </Unfold>
      {problem === undefined ? null : (
        <View style={styles.choice}>
          <FormProblem problem={problem} />
        </View>
      )}
    </View>
  );
}

function Small({ photo, label }: { readonly photo: HomeworkPhoto.Photo; readonly label: string }) {
  return photo.picture._tag === "Here" ? (
    <Image
      source={{ uri: photo.picture.uri }}
      accessible
      aria-label={label}
      resizeMode="cover"
      style={styles.fills}
    />
  ) : (
    <View accessible accessibilityLabel={label} style={[styles.fills, styles.empty]}>
      <Shine />
    </View>
  );
}

/** How each print lies. */
const turns = ["-2deg", "1.6deg", "-1.2deg", "2deg"];

const target = Tokens.layout.minTarget;

const styles = StyleSheet.create({
  prints: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Tokens.space.md,
    paddingTop: Tokens.space.md,
    paddingBottom: Tokens.space.lg,
  },
  // Four stand in a row, and one alone is as large as one of four.
  cell: { width: "22%", minWidth: 68, aspectRatio: 3 / 4 },
  print: {
    flex: 1,
    borderWidth: 4,
    borderColor: "#FFFFFF",
    borderRadius: 3,
    backgroundColor: "#FFFFFF",
    boxShadow: "0 1px 2px rgba(32, 55, 85, 0.4), 0 7px 12px -5px rgba(32, 55, 85, 0.5)",
  },
  fills: { width: "100%", height: "100%" },
  empty: { backgroundColor: "#DDE6F2", overflow: "hidden" },
  // As large as a thumb, around the small cross at the print's corner.
  out: {
    position: "absolute",
    top: -target / 2 + Tokens.space.sm,
    right: -target / 2 + Tokens.space.sm,
    width: target,
    height: target,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: target / 2,
    cursor: "pointer",
  },
  cross: {
    padding: Tokens.space.xs,
    borderRadius: Tokens.radius.pill,
    backgroundColor: "#203755",
  },
  more: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Tokens.space.md,
    cursor: "pointer",
  },
  choice: { paddingBottom: Tokens.space.lg },
});
