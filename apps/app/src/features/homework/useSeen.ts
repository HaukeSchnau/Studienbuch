import { useAtomValue } from "@effect/atom-react";

import { screenReaderOn } from "../../infra/accessibility/screen-reader.ts";
import { useInFront } from "../../ui/navigation/useInFront.ts";

/** Who looks at the homework on this screen, for its list. */
export const useSeen = () => ({
  visible: useInFront(),
  reader: useAtomValue(screenReaderOn),
});
