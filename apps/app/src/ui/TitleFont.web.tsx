import type { ReactNode } from "react";

/** The web's variable font holds every weight (WebStyles.web.tsx), so nothing waits. */
export function TitleFont({ children }: { readonly children: ReactNode }) {
  return children;
}
