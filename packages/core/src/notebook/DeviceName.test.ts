import { assert, it } from "@effect/vitest";

import { DeviceName } from "./DeviceName.ts";

// Each browser names the engines it builds on in its user agent, so the order of the checks
// decides the name.
it("names the browser and the system a user agent names", () => {
  const cases: ReadonlyArray<readonly [string, boolean, string]> = [
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
      false,
      "Chrome auf macOS",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0",
      false,
      "Edge auf Windows",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
      true,
      "Safari auf iPhone",
    ],
    // An iPad asks for desktop pages as a Mac, and only its touch screen gives it away.
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15",
      true,
      "Safari auf iPad",
    ],
    [
      "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36",
      true,
      "Chrome auf Android",
    ],
    [
      "Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36",
      true,
      "Samsung Internet auf Android",
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0",
      false,
      "Firefox auf Linux",
    ],
    ["Something else entirely", false, "Browser"],
  ];

  assert.deepStrictEqual(
    cases.map(([agent, touch]) => DeviceName.ofBrowser(agent, touch)),
    cases.map(([, , name]) => name),
  );
});
