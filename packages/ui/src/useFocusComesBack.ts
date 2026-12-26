import { useRef, type ComponentRef } from "react";
import type { View } from "react-native";

export interface FocusComesBack {
  /** The list is in view: no other page lies over it. */
  readonly visible: boolean;
  /**
   * Where an item stood among the open ones, once the list holds it no longer as one of them.
   * `undefined` for every other item.
   */
  readonly placeOf: (key: string) => number | undefined;
  /** What takes the focus where no open item follows. */
  readonly last: () => ComponentRef<typeof View> | null;
}

/**
 * A ref for a list of boxes to tick, such as the Übersicht's homework, whose items can also be ticked on
 * a page of their own that then closes. In the browser the box of the next open item takes over the
 * keyboard focus that page had (useFocusComesBack.web.ts). On the phones it only holds the ref.
 */
export function useFocusComesBack(_list: FocusComesBack) {
  return useRef<ComponentRef<typeof View>>(null);
}
