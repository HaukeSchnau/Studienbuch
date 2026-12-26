import * as Option from "effect/Option";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";

import { HeadedSheet } from "../../ui/HeadedSheet.tsx";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { KeysState } from "../keys/KeysState.ts";
import { OpenLesson } from "./OpenLesson.tsx";
import { useBesidePage } from "./useLessonBeside.ts";

/**
 * The lesson sheet, opened from a lesson on the Übersicht or in Meine Woche: the system's sheet on the
 * phones, ours on the web. "Hausaufgabe eintragen" and a homework row take its place, so one sheet shows
 * at a time and back leads to the tab it opened from. Where two pages fit, the tab has it (`LessonBeside`).
 */
export function LessonSheetScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const leads = useBesidePage(id);

  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => (leads ? null : <Sheet accountId={accountId} id={id} />),
  });
}

function Sheet({ accountId, id }: { readonly accountId: string; readonly id: string }) {
  const router = useRouter();
  const navigation = useNavigation();

  return (
    <OpenLesson
      accountId={accountId}
      id={id}
      leads="replace"
      sheet={(parts) => (
        <HeadedSheet
          {...parts}
          onClose={() => {
            // The sheet waits a moment for its sticker, and another way back may have come first.
            if (navigation.isFocused()) Navigate.back(router, "/");
          }}
        />
      )}
    />
  );
}
