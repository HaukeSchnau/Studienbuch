// What a browser calls itself in "Geräte" (`DeviceName`): the browser and the system it runs on,
// read from the user agent the server sees anyway.

/** The browser and system a user agent names, such as "Chrome auf macOS". */
export const browserName = (userAgent: string, touch: boolean): string => {
  const has = (pattern: RegExp) => pattern.test(userAgent);

  // Each names the engines it builds on too, so the more specific ones come first.
  const browser = has(/Edg(A|iOS)?\//)
    ? "Edge"
    : has(/OPR\//)
      ? "Opera"
      : has(/SamsungBrowser\//)
        ? "Samsung Internet"
        : has(/Firefox\/|FxiOS\//)
          ? "Firefox"
          : has(/Chrome\/|CriOS\//)
            ? "Chrome"
            : has(/Safari\//)
              ? "Safari"
              : "Browser";

  // iPhones say "like Mac OS X", Android says "Linux", and an iPad asks for desktop pages as a Mac
  // with a touch screen.
  const system = has(/iPhone/)
    ? "iPhone"
    : has(/iPad/) || (has(/Macintosh/) && touch)
      ? "iPad"
      : has(/Android/)
        ? "Android"
        : has(/Macintosh/)
          ? "macOS"
          : has(/Windows/)
            ? "Windows"
            : has(/CrOS/)
              ? "ChromeOS"
              : has(/Linux/)
                ? "Linux"
                : undefined;

  return system === undefined ? browser : `${browser} auf ${system}`;
};

/** The name this browser gives itself, such as "Chrome auf macOS". */
export const thisDeviceName = (): string =>
  browserName(navigator.userAgent, navigator.maxTouchPoints > 1);
