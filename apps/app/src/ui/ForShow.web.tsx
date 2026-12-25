import type { ReactNode } from "react";

/**
 * ForShow.tsx on the web. `inert` also takes it out of the Tab order, which react-native-web's Switch
 * joins even with `focusable={false}`.
 */
export function ForShow({ children }: { readonly children: ReactNode }) {
  return <div inert>{children}</div>;
}
