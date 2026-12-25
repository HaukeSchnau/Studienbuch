import { StyleSheet, View } from "react-native";
import { Tokens } from "@stu/ui/Tokens";

import type { HomeworkPhoto } from "./HomeworkPhoto.ts";
import { PhotoPrint } from "./PhotoPrint.tsx";
import { PhotoViewer, type PhotoViewerProps } from "./PhotoViewer.tsx";
import { useLifted } from "./useLifted.ts";

/**
 * A photo that wasn't taken over, on its note: a small print the student can pick up, so a homework
 * that is gone can still be read from it.
 */
export function RefusedPhoto({
  photo,
  insets,
  onFeel,
}: Pick<PhotoViewerProps, "insets" | "onFeel"> & { readonly photo: HomeworkPhoto.Photo }) {
  const { lifted, lift, putDown, print, from, pictures } = useLifted([photo]);

  return (
    <View style={styles.photo}>
      <PhotoPrint
        ref={print(photo.id)}
        photo={photo}
        label="Foto"
        turn={-2}
        lifted={lifted !== undefined}
        onLift={() => {
          onFeel("light");
          lift(photo.id);
        }}
      />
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

const styles = StyleSheet.create({ photo: { width: 92, marginVertical: Tokens.space.xs } });
