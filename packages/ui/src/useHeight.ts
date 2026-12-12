import { useLayout } from "./useLayout.ts";

/**
 * A view's height, `undefined` until its first layout: spread `props` onto the view. On the web
 * (useHeight.web.ts) the height lands before the browser paints, so a size that follows it is
 * never a frame behind its view.
 */
export function useHeight() {
  const { layout, onLayout } = useLayout();

  return { height: layout?.height, props: { onLayout } };
}
