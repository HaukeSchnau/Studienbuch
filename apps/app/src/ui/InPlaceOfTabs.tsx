import { createContext, type ReactNode, useContext } from "react";

const InPlace = createContext(false);

/**
 * Around the tabs and the scenes that stand in their place, such as the first start. The router can go
 * back there, but that would only turn the page behind the scene.
 */
export function InPlaceOfTabs({ children }: { readonly children: ReactNode }) {
  return <InPlace value={true}>{children}</InPlace>;
}

/** Whether this stands in place of the tabs, where nothing leads back. */
export const useInPlaceOfTabs = () => useContext(InPlace);
