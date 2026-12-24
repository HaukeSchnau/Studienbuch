// What a keyboard reaches, unless something took it out of the tab order already.
const tabbable = ["a[href]", "button", "input", "select", "textarea", "[tabindex]"]
  .map((selector) => `${selector}:not([tabindex="-1"])`)
  .join(",");

/**
 * A ref that takes every control inside `element` out of the tab order, also those a later render
 * adds, for a picture made of live controls that a pointer may still try out. Hide it from screen
 * readers too, with `aria-hidden`.
 */
export const outOfTabOrder = (element: HTMLElement | null) => {
  if (element === null) return;

  const update = () => {
    for (const control of element.querySelectorAll(tabbable))
      control.setAttribute("tabindex", "-1");
  };

  update();

  const observer = new MutationObserver(update);

  observer.observe(element, { subtree: true, childList: true, attributeFilter: ["tabindex"] });

  return () => observer.disconnect();
};
