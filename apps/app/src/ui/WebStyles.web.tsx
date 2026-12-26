import latin from "@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2";
import latinExtended from "@fontsource-variable/nunito/files/nunito-latin-ext-wght-normal.woff2";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";

// Nunito's variable font, as @fontsource-variable/nunito declares it. Metro bundles no files that CSS
// links to, so the faces name the asset URLs Metro gives the imports. German needs latin and
// latin-ext only.
const face = (file: string, unicodeRange: string) =>
  `@font-face{font-family:"Nunito Variable";font-style:normal;font-display:swap;font-weight:200 1000;src:url(${file}) format("woff2-variations");unicode-range:${unicodeRange}}`;

const fonts = [
  face(
    latin,
    "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
  ),
  face(
    latinExtended,
    "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
  ),
].join("\n");

// react-native-web's Modal fades and its Switch slides whatever the browser asks for, so no motion
// is the rule for the whole document. A length of 0 still ends an animation, which Modal waits for.
// The spinner of ActivityIndicator keeps turning, as the only sign that something runs.
const reducedMotion =
  '@media (prefers-reduced-motion:reduce){:not([role="progressbar"] *){animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important;transition-delay:0s!important}}';

// Every word fits a line of the narrowest phone. In a narrower window, such as a phone's browser at
// 200 %, a long one would break at any letter. `:where` lets a text rule hyphens out (Text.tsx).
const syllables = `@media (max-width:${String(Tokens.layout.reflowWidth - 1)}px){:where([dir="auto"]){hyphens:auto;hyphenate-limit-chars:8 3 3}}`;

/**
 * The CSS variables behind `Theme.useTheme()`, the font, no motion for who asks for less, syllables in
 * a narrow window, and the browser's bar in the canvas's colour, which every screen but the Übersicht
 * has at its top. React hoists all of it into the document's head.
 */
export function WebStyles() {
  return (
    <>
      <style href="studienbuch-theme" precedence="default">
        {`${fonts}\n${Theme.css}\n${reducedMotion}\n${syllables}`}
      </style>
      <meta
        name="theme-color"
        media="(prefers-color-scheme: light)"
        content={Tokens.color.light.canvas}
      />
      <meta
        name="theme-color"
        media="(prefers-color-scheme: dark)"
        content={Tokens.color.dark.canvas}
      />
    </>
  );
}
