/// <reference lib="dom" />
import type { ComponentRef } from "react";
import type { View } from "react-native";

/** The DOM element behind a view's ref on the web. */
export const elementOf = (view: ComponentRef<typeof View> | null) =>
  view instanceof HTMLElement ? view : undefined;
