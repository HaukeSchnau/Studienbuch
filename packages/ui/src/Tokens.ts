// Design tokens: the one source for the app, the landing page and the CSS variables `Theme` generates.
// Values are A9's (design-language.md, section 5, decided as D46 to D51).
export * as Tokens from "./Tokens.ts";

const light = {
  // The old web's very pale green, behind every screen (design-language.md, decision of 2026-11-11).
  canvas: "#EEF5ED",
  surface: "#FFFFFF",
  raised: "#FFFFFF",
  // Navy: body text, and the tint of every shadow.
  ink: "#203755",
  inkSoft: "#5B6B80",
  // Decoration only, never the only cue.
  hairline: "#E4E8EE",
  // Between the rows of a list that stands on the canvas.
  rule: "#DCE7DA",
  // The one chosen on a switch, over its `track`.
  thumb: "#FFFFFF",
  // Light cards separate from the canvas by their shadow, dark cards by this border.
  cardEdge: "transparent",
  // Text green for text, icons and filled buttons. The brand green fails 4.5:1 with white (D50).
  accent: "#097D00",
  onAccent: "#FFFFFF",
  accentTint: "#EEF5ED",
  // Our own tab bar, the pill behind its chosen glyph, and the paler one behind a chosen name in the
  // wide web page's sidebar, where the name stands on it.
  tabBar: "#E6F0E3",
  tabPill: "#C5E3BE",
  railPill: "#E0F1DC",
  // Button blue for links and secondary buttons (D50), a shade under legacy's #2A6FC7 so a link
  // reads 4.5:1 on the warning tint of a banner too.
  action: "#2869C0",
  onAction: "#FFFFFF",
  // Legacy accentDesaturated: pale blue panels behind ink.
  actionTint: "#EBF1F9",
  // What unfolds from a sticker on a card, joined to it: white cards stand on it.
  unfolded: "#E0EBFB",
  danger: "#A42B33",
  dangerTint: "#F6E1E3",
  warning: "#8D5703",
  warningTint: "#FEEDDA",
  // The straight amber pill and pencil of an exam, the same in both schemes.
  exam: "#F7A928",
  onExam: "#203755",
  // The yellow note stuck on a changed lesson (D76), its ink and its folded corner.
  note: "#FFE27A",
  noteInk: "#203755",
  noteFold: "#E9C649",
  // A sheet of paper, such as an absence's slip: its lines, what is written on it, and the green of
  // its stamp and button. It stays light in the dark scheme, as paper on a dark desk.
  paper: "#FFFFFF",
  // A sheet that needs the student, in the note's yellow.
  paperNote: "#FFE27A",
  paperRule: "#DCE6F4",
  paperInk: "#203755",
  paperSoft: "#56667C",
  paperAccent: "#097D00",
  // What unfolds from a sticker on the sheet, as `unfolded` does on a card.
  paperFold: "#E0EBFB",
  paperWarning: "#8D5703",
  // The Halbjahr's squares: a school day, one missed and excused, and one someone still has to sign.
  // A missed exam has the mark, with white on it.
  examMark: "#C4303A",
  schoolDay: "#D5E3D2",
  dayMissed: "#3B7FD9",
  dayOpen: "#FFC531",
  // The brand green: hero fill and illustrations. Only large text sits on it.
  hero: "#33A42B",
  heroEdge: "#3B7FD9",
  // The wave's line where the day is still ahead; what is over is `heroEdge`.
  waveAhead: "#A9CBFA",
  // Snow under the wave in the winter holidays, with the light scheme's ink on it in both.
  snowGround: "#F7FBFF",
  // The hand-drawn underline under a greeting on the hero.
  heroUnderline: "#CFE3FF",
  // Under the choices of a switch, such as the week's day buttons.
  track: "#DDE9DB",
  // Homework's blue: the panel and its page. White text on it reads 4.7:1.
  panel: "#3674C7",
  // The band below a homework that is swiped, with "Erledigt" in white.
  panelBand: "#2A5EA5",
  // The dot of what is due today or late. No yellow reads 4.5:1 on the blue, so no text takes it.
  panelMark: "#FFE27A",
  // A sheet and the fields to write in on it.
  sheet: "#FFFFFF",
  sheetField: "#EEF5ED",
  // The one chosen of a sheet's choices, with white text.
  chosen: "#3674C7",
  // Navy on a card: the "Hausaufgabe offen" pill on a lesson.
  homework: "#203755",
  onHomework: "#FFFFFF",
  // The picture across days without school: the sky, two hills under snow or in summer, and the firs.
  sky: "#CFE3FF",
  snowFar: "#E6F1FF",
  snow: "#FFFFFF",
  meadowFar: "#A9DCA2",
  meadow: "#7CC775",
  fir: "#6FA9A0",
  // The decorative blobs, drawn at 45 % opacity. Landing page, onboarding and empty states only.
  blobGreen: "#6DB868",
  blobBlue: "#76A6E5",
  // The old web's grey pill field on a white card, and its error ring.
  fieldFill: "rgba(229, 229, 229, 0.6)",
  // A text field's outline: 3:1 against the card and the field's fill, so an empty field shows
  // where it is (WCAG 1.4.11). The hairline is too faint for that.
  fieldEdge: "#7F8B9C",
  // The focus ring of a pill field and a code box: the old web's blue at full strength. At its
  // 40 % it read 1.65:1, and a focus indicator needs 3:1 against the card (WCAG 1.4.11).
  fieldRing: "#3B7FD9",
  fieldRingInvalid: "rgba(164, 43, 51, 0.3)",
} as const;

export type ColorName = keyof typeof light;

export type Palette = Readonly<Record<ColorName, string>>;

const dark = {
  canvas: "#0F1C16",
  surface: "#131A24",
  raised: "#1B232E",
  ink: "#E7ECF2",
  inkSoft: "#A6AFBB",
  hairline: "#2C333D",
  rule: "#22332A",
  thumb: "#33473B",
  cardEdge: "#2C333D",
  accent: "#65C55B",
  onAccent: "#06210A",
  accentTint: "#15291A",
  tabBar: "#17221C",
  tabPill: "#2F5237",
  railPill: "#24402A",
  action: "#77ADF5",
  onAction: "#0B1B33",
  actionTint: "#132238",
  unfolded: "#22324A",
  danger: "#F2979B",
  dangerTint: "#3D1D20",
  warning: "#E2A94F",
  warningTint: "#33240C",
  exam: "#F7A928",
  onExam: "#203755",
  note: "#D8BC55",
  noteInk: "#1C1A0E",
  noteFold: "#B89B35",
  paper: "#E3E9F0",
  paperNote: "#D8BC55",
  paperRule: "#C6D2E2",
  paperInk: "#203755",
  paperSoft: "#4F5E73",
  paperAccent: "#076B00",
  paperFold: "#C9D9EF",
  paperWarning: "#7D4C02",
  examMark: "#C4303A",
  schoolDay: "#26392E",
  dayMissed: "#5B9AED",
  dayOpen: "#FFC531",
  hero: "#1F6D18",
  heroEdge: "#5B9AED",
  waveAhead: "#3F6187",
  snowGround: "#C9D8E8",
  heroUnderline: "#A9CBFA",
  track: "#1C2C23",
  panel: "#1B3A63",
  panelBand: "#2C5690",
  panelMark: "#FFE27A",
  sheet: "#18221F",
  sheetField: "#22303A",
  chosen: "#3674C7",
  homework: "#2A6FC7",
  onHomework: "#FFFFFF",
  sky: "#1C3350",
  snowFar: "#697B93",
  snow: "#728192",
  meadowFar: "#52736F",
  meadow: "#406B5E",
  fir: "#3C606E",
  blobGreen: "#1F5A1B",
  blobBlue: "#1E4170",
  fieldFill: "rgba(255, 255, 255, 0.07)",
  fieldEdge: "#6B7787",
  fieldRing: "#77ADF5",
  fieldRingInvalid: "rgba(242, 151, 155, 0.4)",
} as const satisfies Palette;

export const color = { light, dark } as const;

export type Scheme = keyof typeof color;

// Overrides under iOS Increase Contrast, Android high-contrast text and `prefers-contrast: more`.
export const highContrast = {
  light: { accent: "#066201", inkSoft: "#3E4C5E", action: "#1F5AA8", hairline: "#9AA6B4" },
  dark: { accent: "#8BDE80", inkSoft: "#CBD3DD", action: "#A4C8FA" },
} as const satisfies Record<Scheme, Partial<Palette>>;

// Course colours, chosen by subject (D49). `fill` carries white labels at 6:1 or more in both schemes;
// `tint` and `text` are for list rows and badges; `cell` and `onCell` for a lesson in the week that
// isn't today's, a step stronger because the canvas is tinted too. Dark has one pair for both.
export const subject = {
  red: {
    fill: "#BF2424",
    cell: "#FCD5D1",
    onCell: "#981B1B",
    tint: "#FEEBE9",
    text: "#BA3535",
    tintDark: "#4D2623",
    textDark: "#E7867E",
  },
  rust: {
    fill: "#A84403",
    cell: "#FCDCCB",
    onCell: "#843503",
    tint: "#FEECE4",
    text: "#AD4601",
    tintDark: "#4C2817",
    textDark: "#E38B63",
  },
  amber: {
    fill: "#8D5703",
    cell: "#FBDFB8",
    onCell: "#6F4402",
    tint: "#FEEDDA",
    text: "#8F5B05",
    tintDark: "#462D0B",
    textDark: "#D49648",
  },
  olive: {
    fill: "#4B6D01",
    cell: "#DDEDC0",
    onCell: "#3A5501",
    tint: "#EBF5DB",
    text: "#557003",
    tintDark: "#2C3813",
    textDark: "#90AF57",
  },
  green: {
    fill: "#037233",
    cell: "#CBEFD2",
    onCell: "#035A29",
    tint: "#E0F7E4",
    text: "#047735",
    tintDark: "#193B22",
    textDark: "#65B678",
  },
  teal: {
    fill: "#006F66",
    cell: "#C2EFE8",
    onCell: "#00574F",
    tint: "#D7F8F3",
    text: "#04746B",
    tintDark: "#013C37",
    textDark: "#1DB9AA",
  },
  cyan: {
    fill: "#016B8C",
    cell: "#C6EAF9",
    onCell: "#01546E",
    tint: "#DEF5FE",
    text: "#01708F",
    tintDark: "#01394A",
    textDark: "#35B1DA",
  },
  blue: {
    fill: "#255DCA",
    cell: "#D3E2FD",
    onCell: "#1B459A",
    tint: "#E8F1FF",
    text: "#2264C1",
    tintDark: "#1F3351",
    textDark: "#73A4ED",
  },
  indigo: {
    fill: "#5E51C9",
    cell: "#DBDDFE",
    onCell: "#4635A4",
    tint: "#EDEFFF",
    text: "#5B59C3",
    tintDark: "#2D2F51",
    textDark: "#959BED",
  },
  violet: {
    fill: "#883FBB",
    cell: "#E9D8F8",
    onCell: "#6D2E98",
    tint: "#F4ECFE",
    text: "#834AB8",
    tintDark: "#3A2A4B",
    textDark: "#B690E1",
  },
  magenta: {
    fill: "#AA2E8F",
    cell: "#FAD3F0",
    onCell: "#882270",
    tint: "#FEE9F9",
    text: "#A73895",
    tintDark: "#45263F",
    textDark: "#D387C2",
  },
  slate: {
    fill: "#4D657F",
    cell: "#D8E4F1",
    onCell: "#3A4E64",
    tint: "#E9F1FA",
    text: "#506982",
    tintDark: "#29343F",
    textDark: "#8BA6C1",
  },
} as const;

export type SubjectSlot = keyof typeof subject;

// How much of its colour a past lesson's cell keeps over the canvas, with `inkSoft` on it at 4.5:1.
export const pastLesson = 0.4;

// Nunito for everything we draw (D47); native chrome keeps the system font. Native registers the font
// under this name, and `Theme.fontFamily` maps it to the web font stack.
export const fontFamily = "Nunito";

// Nunito's digits are tabular by default (every figure is 600 units wide), so times and grades line
// up without a feature flag. `ios` is the Dynamic Type ramp passed as `dynamicTypeRamp`; Android
// scales `sp` by itself. The weights are a step calmer than design-language.md's, after Hauke found
// them too bold on the landing page's phones (m1-screens.md, "Type").
export const type = {
  // A screen's title on the canvas, and the shown week's dates in its place.
  screen: { size: 32, line: 40, weight: "900", ios: "largeTitle" },
  dates: { size: 24, line: 28, weight: "900", ios: "title2" },
  // "Moin, Lena!" over the day.
  greeting: { size: 26, line: 32, weight: "800", ios: "title1" },
  // On the green of the way in: a step's title, and the smallest text that stands there, which white
  // reaches only 3.2:1 on.
  step: { size: 33, line: 40, weight: "900", ios: "largeTitle", maxScale: 1.4 },
  sky: { size: 19, line: 25, weight: "800", ios: "title3", maxScale: 2 },
  display: { size: 34, line: 41, weight: "700", ios: "largeTitle" },
  title1: { size: 28, line: 34, weight: "700", ios: "title1" },
  title2: { size: 22, line: 28, weight: "700", ios: "title2" },
  title3: { size: 20, line: 26, weight: "600", ios: "title3" },
  headline: { size: 17, line: 22, weight: "600", ios: "headline" },
  body: { size: 17, line: 24, weight: "400", ios: "body" },
  callout: { size: 16, line: 22, weight: "400", ios: "callout" },
  subhead: { size: 15, line: 20, weight: "500", ios: "subheadline" },
  footnote: { size: 13, line: 18, weight: "600", ios: "footnote" },
  // A lesson in the week's grid: its subject, its room under it, and the note of a change. The grid
  // fits each word to its column (TextWidth.ts), down to 11.
  lesson: { size: 14.5, line: 18, weight: "900", ios: "caption1" },
  lessonRoom: { size: 13, line: 16, weight: "700", ios: "caption1" },
  lessonNote: { size: 12.5, line: 16, weight: "800", ios: "caption1" },
  // The day of the month over its column.
  dayNumber: { size: 20, line: 24, weight: "900", ios: "title3" },
  // The week's cells from 768 points on: the subject, and the teacher and room under it.
  caption: { size: 12, line: 16, weight: "700", ios: "caption1", maxScale: 1.3 },
  caption2: { size: 11, line: 14, weight: "600", ios: "caption2", maxScale: 1.3 },
  figure: { size: 34, line: 38, weight: "700", ios: "largeTitle" },
} as const;

// Every margin, padding and gap comes from here or `layout` (studienbuch/spacing-from-tokens).
export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;

export const layout = {
  // From the screen's edge to a card's, and the hero's title, so both share one left edge.
  gutter: space.lg,
  // The new look's left and right margin, for a screen's title and everything under it.
  margin: space.lg + space.xs,
  // The same on a tablet and a wide page, where the Übersicht has room (new look, round three).
  wideMargin: space.xxl + space.xs,
  // From a card's edge to its content, as legacy's cards.
  cardPadding: space.lg,
  // What stands over a sheet's upper edge: how large it is, how far in and how far over the edge.
  sheetHead: { size: 100, left: space.lg + space.xxs, over: space.xl + space.md },
  // The larger of Apple's 44 pt and Android's 48 dp, on every platform.
  minTarget: 48,
  // The least page that holds two phones' pages side by side (Pages.ts). Pages ask their own frame
  // (Frame.useFrame).
  widePage: 642,
  // Lower than this, as on a phone held sideways, a page has no room to spare.
  leastHeight: 480,
  // The least page on which Meine Woche's wide grid writes "Werte und Normen" in full.
  wideWeek: 647,
  // The window from which the web has its rail, and sheets lie in its middle.
  wideBreakpoint: 768,
  // A sheet in the window's middle is this wide at most.
  dialogWidth: 560,
  // From here on the web's tabs show their names beside the icons (useArrangement).
  sidebarBreakpoint: 1100,
  railWidth: 96,
  sidebarWidth: 216,
  contentMaxWidth: 720,
  // Meine Woche's grid, whose cells need the room for full names and details (m2-5-week.md).
  weekMaxWidth: 1180,
  // From this font scale on, rows stack their label above their value (useLargeText).
  largeTextAtFontScale: 1.35,
  // The phone the screens are drawn for, 390 points wide.
  phoneWidth: 390,
  // WCAG 1.4.10's width: 1280 px at 400 % zoom. At it or below, rows stack as at large text.
  reflowWidth: 320,
} as const;

// Nested shapes subtract the padding: a card of 28 with padding 8 holds an inner shape of 20.
export const radius = {
  cell: 10,
  lesson: 16,
  field: 16,
  tile: 20,
  card: 28,
  panel: 36,
  pill: 999,
} as const;

// React Native 0.88 `boxShadow` strings, identical on iOS, Android and the web.
const elevationLight = {
  card: "0 6px 16px rgba(32, 55, 85, 0.08)",
  raised: "0 18px 48px rgba(32, 55, 85, 0.12)",
  float: "0 10px 30px rgba(32, 55, 85, 0.16)",
} as const;

export type ElevationName = keyof typeof elevationLight;

export const elevation = {
  light: elevationLight,
  dark: {
    card: "none",
    raised: "none",
    float: "0 10px 30px rgba(0, 0, 0, 0.5)",
  } satisfies Record<ElevationName, string>,
} as const;

// How far a press gives way and how fast (Press.tsx). What moves on a spring is in Springs.ts.
export const motion = {
  press: { scale: { button: 0.96, cell: 0.94 }, duration: 90 },
} as const;
