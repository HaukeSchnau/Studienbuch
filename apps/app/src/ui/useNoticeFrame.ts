import { useLargeFont } from "@stu/ui/useLargeText";
import { useWindowDimensions } from "react-native";

import { SheetRoom } from "./navigation/SheetRoom.ts";
import type { NoticeRoom } from "./NoticeRoom.ts";
import { useClearTop } from "./useClearTop.ts";
import { useWindowHeight } from "./useWindowHeight.ts";

/** What a notice above the screens finds here, for `NoticeRoom`. */
export const useNoticeFrame = (): NoticeRoom.Frame => ({
  height: useWindowHeight(),
  fontScale: useWindowDimensions().fontScale,
  large: useLargeFont(),
  top: useClearTop(),
  above: SheetRoom.useTakenByBanner().height,
});
