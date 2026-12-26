import { StyleSheet, View } from "react-native";
import { Tokens } from "@stu/ui/Tokens";

import { HomeworkPhoto } from "./HomeworkPhoto.ts";
import { PhotoPrint } from "./PhotoPrint.tsx";
import { PhotoViewer, type PhotoViewerProps } from "./PhotoViewer.tsx";
import { useLifted } from "./useLifted.ts";

const turns = [-2, 1.5, -1, 2];

/**
 * The photos of a change that wasn't taken over, or of a replaced homework, on its note: small prints
 * the student can pick up, so a homework that is gone can still be read from them.
 */
export function NotePhotos({
  photos,
  insets,
  onFeel,
}: Pick<PhotoViewerProps, "insets" | "onFeel"> & {
  readonly photos: ReadonlyArray<HomeworkPhoto.Photo>;
}) {
  const { lifted, lift, putDown, print, from, pictures } = useLifted(photos);

  return (
    <View style={styles.photos}>
      {photos.map((photo, index) => (
        <View key={photo.id} style={styles.photo}>
          <PhotoPrint
            ref={print(photo.id)}
            photo={photo}
            label={HomeworkPhoto.name(index, photos.length)}
            turn={turns[index % turns.length] ?? 0}
            lifted={lifted === photo.id}
            onLift={() => {
              onFeel("light");
              lift(photo.id);
            }}
          />
        </View>
      ))}
      {lifted === undefined ? null : (
        <PhotoViewer
          pictures={pictures}
          shown={lifted}
          onShow={lift}
          onClose={putDown}
          from={from}
          insets={insets}
          onFeel={onFeel}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  photos: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Tokens.space.md,
    marginVertical: Tokens.space.xs,
  },
  photo: { width: 92 },
});
