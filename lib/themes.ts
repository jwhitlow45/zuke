/**
 * The colors of Zuke, each theme in light and in dark. A page gets the ones
 * chosen as CSS variables, in a style in its head, so it is never drawn in others
 * first.
 *
 * The first theme is what a new account has. The others were made from its
 * lightness, with colors of their own, so text reads equally well in all of them.
 * tests/themes.test.ts checks that.
 */

export type Mode = "light" | "dark";
export const APPEARANCES = ["auto", "light", "dark"] as const;
export type Appearance = (typeof APPEARANCES)[number];
export const APPEARANCE_LABELS: Record<Appearance, string> = { auto: "Automatic", light: "Light", dark: "Dark" };

const OWN = [
  "ground", "surface", "raised", "sunken", "line", "line-strong", "text", "muted", "accent", "on-accent", "accent-wash",
  /** The bars behind the two lists under the graph: what the most time went to, and where it came from. As light as each other, so they read the same and still tell apart. */
  "bar", "bar-place",
  "heat-0", "heat-1", "heat-2", "heat-3", "heat-4",
] as const;
type Colors = Record<(typeof OWN)[number], string>;
type Theme = { name: string } & Record<Mode, Colors>;

const THEMES = {
  eggplant: {
    name: "Eggplant",
    light: {
      ground: "#f4f1ea", surface: "#ffffff", raised: "#ffffff", sunken: "#efebe2", line: "#e4dfd3", "line-strong": "#cbc4b4",
      text: "#221d2b", muted: "#6a6373", accent: "#4a5bd0", "on-accent": "#ffffff", "accent-wash": "#eceefb",
      bar: "#d5daf6", "bar-place": "#e6d4f2", "heat-0": "#ece7dc", "heat-1": "#c3c9f1", "heat-2": "#93a0e6", "heat-3": "#6476da", "heat-4": "#3a48ad",
    },
    dark: {
      ground: "#131117", surface: "#1c1a20", raised: "#433d50", sunken: "#26232c", line: "#2e2a35", "line-strong": "#4a4454",
      text: "#f0edf4", muted: "#a49cb0", accent: "#8b99f5", "on-accent": "#14121a", "accent-wash": "#262a47",
      bar: "#343c70", "bar-place": "#4a385c", "heat-0": "#27242d", "heat-1": "#2f3766", "heat-2": "#44519c", "heat-3": "#5f70d6", "heat-4": "#94a1fa",
    },
  },
  cucumber: {
    name: "Cucumber",
    light: {
      ground: "#eef3ec", surface: "#ffffff", raised: "#ffffff", sunken: "#e7eee4", line: "#dae2d6", "line-strong": "#bec9b9",
      text: "#15241c", muted: "#586960", accent: "#20723f", "on-accent": "#ffffff", "accent-wash": "#e6f3e8",
      bar: "#c8e4ce", "bar-place": "#c3e2ea", "heat-0": "#e3eadf", "heat-1": "#b7d5be", "heat-2": "#80b48d", "heat-3": "#4a9260", "heat-4": "#0f6634",
    },
    dark: {
      ground: "#10140e", surface: "#191d17", raised: "#3b4437", sunken: "#22261f", line: "#282f25", "line-strong": "#414b3d",
      text: "#ecf0e9", muted: "#9ca598", accent: "#64c683", "on-accent": "#11150f", "accent-wash": "#1a3321",
      bar: "#214c2e", "bar-place": "#224750", "heat-0": "#222820", "heat-1": "#174627", "heat-2": "#1b6939", "heat-3": "#299151", "heat-4": "#64c080",
    },
  },
  plum: {
    name: "Plum",
    light: {
      ground: "#f7eff2", surface: "#ffffff", raised: "#ffffff", sunken: "#f3e8ed", line: "#e8dbe1", "line-strong": "#d1bfc7",
      text: "#2a1b22", muted: "#715f67", accent: "#a93486", "on-accent": "#ffffff", "accent-wash": "#f9eaf3",
      bar: "#f0d1e4", "bar-place": "#e0d6f4", "heat-0": "#f0e4e9", "heat-1": "#edbad9", "heat-2": "#da86bb", "heat-3": "#c0509c", "heat-4": "#901970",
    },
    dark: {
      ground: "#161013", surface: "#1f191c", raised: "#4a3c42", sunken: "#2a2226", line: "#34292e", "line-strong": "#524249",
      text: "#f4ecef", muted: "#ae9da4", accent: "#e288c2", "on-accent": "#171114", "accent-wash": "#3c2433",
      bar: "#5a314c", "bar-place": "#463a5c", "heat-0": "#2b2327", "heat-1": "#542b46", "heat-2": "#7f3f69", "heat-3": "#ae5990", "heat-4": "#de89bf",
    },
  },
  miso: {
    name: "Miso",
    light: {
      ground: "#faf0e1", surface: "#fffcf8", raised: "#fffcf8", sunken: "#f6ead7", line: "#edddc6", "line-strong": "#d6c2a2",
      text: "#2a1d13", muted: "#706156", accent: "#964c15", "on-accent": "#ffffff", "accent-wash": "#faebe3",
      bar: "#f3d5c3", "bar-place": "#e6ddb0", "heat-0": "#f4e5cf", "heat-1": "#e6c4b0", "heat-2": "#d09775", "heat-3": "#b46b3c", "heat-4": "#863f00",
    },
    dark: {
      ground: "#16110a", surface: "#1f1b14", raised: "#4b3f2d", sunken: "#29241c", line: "#322b21", "line-strong": "#4f4638",
      text: "#f2eee7", muted: "#aaa193", accent: "#e99a69", "on-accent": "#16130d", "accent-wash": "#3f2617",
      bar: "#5e361b", "bar-place": "#484221", "heat-0": "#2b251c", "heat-1": "#55311a", "heat-2": "#814823", "heat-3": "#af6534", "heat-4": "#e09567",
    },
  },
  radish: {
    name: "Radish",
    light: {
      ground: "#f1f1f3", surface: "#ffffff", raised: "#ffffff", sunken: "#ebebed", line: "#dfdfe1", "line-strong": "#c4c4c8",
      text: "#202023", muted: "#646469", accent: "#323239", "on-accent": "#ffffff", "accent-wash": "#eeeef2",
      bar: "#d8d8e0", "bar-place": "#f5d1d7", "heat-0": "#e7e7ea", "heat-1": "#cbcbcf", "heat-2": "#a5a5ab", "heat-3": "#7f7f87", "heat-4": "#55555c",
    },
    dark: {
      ground: "#121213", surface: "#1b1b1c", raised: "#404043", sunken: "#242526", line: "#2c2c2e", "line-strong": "#47474a",
      text: "#eeeef0", muted: "#a2a2a6", accent: "#dadae0", "on-accent": "#131314", "accent-wash": "#2c2c32",
      bar: "#40404a", "bar-place": "#5a353c", "heat-0": "#252527", "heat-1": "#3b3b3e", "heat-2": "#58585c", "heat-3": "#7a7a80", "heat-4": "#a9a9ae",
    },
  },
  nori: {
    name: "Nori",
    light: {
      ground: "#ecf3f5", surface: "#ffffff", raised: "#ffffff", sunken: "#e4edf0", line: "#d6e2e5", "line-strong": "#b9c8cc",
      text: "#132229", muted: "#566871", accent: "#02717a", "on-accent": "#ffffff", "accent-wash": "#e0f3f5",
      bar: "#bce4e9", "bar-place": "#c1e6d4", "heat-0": "#dfeaec", "heat-1": "#b0d4d8", "heat-2": "#72b2b9", "heat-3": "#2b909a", "heat-4": "#00616a",
    },
    dark: {
      ground: "#000000", surface: "#111618", raised: "#374347", sunken: "#1b2224", line: "#202a2c", "line-strong": "#3c4a4e",
      text: "#e9f0f2", muted: "#93a6ab", accent: "#55c9d6", "on-accent": "#0f1416", "accent-wash": "#093337",
      bar: "#014b51", "bar-place": "#254a3b", "heat-0": "#202729", "heat-1": "#06444a", "heat-2": "#04656e", "heat-3": "#028b97", "heat-4": "#4ebbc7",
    },
  },
} satisfies Record<string, Theme>;

export type ThemeId = keyof typeof THEMES;
export const THEME_IDS = Object.keys(THEMES) as ThemeId[];
export const DEFAULT_THEME: ThemeId = "eggplant";
export const isTheme = (id: unknown): id is ThemeId => typeof id === "string" && Object.hasOwn(THEMES, id);
export const isAppearance = (value: unknown): value is Appearance => APPEARANCES.includes(value as Appearance);
export const themeName = (id: ThemeId): string => THEMES[id].name;

/**
 * What the graphs, the icons of the kinds, and what fills up are drawn in: one
 * color for each kind, in the order of CATEGORIES. Chosen apart from the theme.
 *
 * Every set but the first was searched for so that any two of its colors can be
 * told apart, also by color blind eyes. tests/themes.test.ts checks that.
 */
const GRAPHS = {
  pickles: { name: "Pickles", light: ["#4a5bd0", "#e8a200", "#d8405a", "#b06fd8", "#3f8f3a"], dark: ["#6f80ee", "#cf8f0a", "#e25f78", "#a874d8", "#4a9c44"] },
  sushi: { name: "Sushi", light: ["#ba4802", "#519d67", "#3a60b1", "#eb7297", "#d4ac1e"], dark: ["#d35604", "#439167", "#4c73cc", "#e66f9e", "#ba9a13"] },
  sweets: { name: "Sweets", light: ["#c94d83", "#4eb89f", "#d6ab2f", "#764cb4", "#2f8cd3"], dark: ["#ed64ae", "#1f9778", "#c0970e", "#875fc5", "#52a0e4"] },
  garden: { name: "Garden", light: ["#2f8334", "#d4aa23", "#d44b6a", "#2e83d3", "#7d43a2"], dark: ["#388733", "#bc990b", "#e85a79", "#419aed", "#965ab5"] },
  sea: { name: "Sea", light: ["#008e9e", "#e2a224", "#d3574c", "#4855b9", "#67bf90"], dark: ["#008d9e", "#cb9116", "#d2544f", "#717ce3", "#52b479"] },
  sunset: { name: "Sunset", light: ["#8e258f", "#e59a33", "#d94754", "#5962d0", "#0b99b1"], dark: ["#ac47af", "#d98811", "#e04a5f", "#6c79f1", "#2ba3b9"] },
} satisfies Record<string, { name: string } & Record<Mode, string[]>>;

export type GraphId = keyof typeof GRAPHS;
export const GRAPH_IDS = Object.keys(GRAPHS) as GraphId[];
export const DEFAULT_GRAPH: GraphId = "pickles";
export const isGraph = (id: unknown): id is GraphId => typeof id === "string" && Object.hasOwn(GRAPHS, id);
export const graphName = (id: GraphId): string => GRAPHS[id].name;

/** All that is chosen on the Theme page. */
export type Look = { theme: ThemeId; appearance: Appearance; graph_colors: GraphId };
/** With whether all devices of the account have it. */
export type SharedLook = Look & { same_theme: boolean };
export const lookOf = ({ theme, appearance, graph_colors, same_theme }: SharedLook): SharedLook => ({ theme, appearance, graph_colors, same_theme });
export const isLook = (look: Record<keyof Look, unknown>): look is Look => isTheme(look.theme) && isAppearance(look.appearance) && isGraph(look.graph_colors);

const lightOf = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => (Math.max(lightOf(a), lightOf(b)) + 0.05) / (Math.min(lightOf(a), lightOf(b)) + 0.05);

const INK = "#16130a";
const mix = (color: string, share: number, into: string) => `color-mix(in oklab, ${color} ${share}%, ${into})`;

/** The bars of the two lists and the map of the year, in shades of a set's own first and fourth color. */
function shades(mode: Mode): Record<string, string> {
  const [bar, ...heat] = mode === "light" ? [24, 28, 55, 82] : [38, 35, 60, 88];
  return {
    bar: mix("var(--stat-1)", bar!, "var(--surface)"), "bar-place": mix("var(--stat-4)", bar!, "var(--surface)"),
    ...Object.fromEntries(heat.map((share, i) => [`heat-${i + 1}`, mix("var(--stat-1)", share, "var(--surface)")])),
    "heat-4": mix("var(--stat-1)", 78, mode === "light" ? "black" : "white"),
    // Any two colors of these sets are far enough apart to stand next to each other. The gray by day is a dark one, because a middle gray looks like some of them to color blind eyes.
    "way-import": "var(--stat-5)", "way-playlist": "var(--stat-4)", ...(mode === "light" && { "way-hand": "#423d4b" }),
  };
}

function graphColors(id: GraphId, mode: Mode, surface: string): Record<string, string> {
  const colors = Object.fromEntries(GRAPHS[id][mode].flatMap((color, i) => [
    [`stat-${i + 1}`, color],
    // What is drawn on it. White on the darker colors by day, and yellow is too light for that.
    [`on-stat-${i + 1}`, contrast(surface, color) >= 3 ? surface : INK],
  ]));
  // The first set goes with every theme, so there the themes keep the shades made for them.
  return id === DEFAULT_GRAPH ? colors : { ...colors, ...shades(mode) };
}

const PALE = "contrast(.6) brightness(1.3)", DIM = "contrast(.6) brightness(.6)";

/** The same in every theme: red still means trouble, a word is marked in yellow, and flashcards have the colors of Anki, where new ones are blue. */
const SHARED: Record<Mode, Record<string, string>> = {
  light: {
    danger: "#b3263f", good: "#2c6e28", fresh: "#2456c4", hard: "#8a4b00", badge: "#c22f4b", marker: "#ffd978",
    takuan: "#e8a200", "way-import": "#477314", "way-playlist": "#793942", "way-hand": "#95919c",
    /* The shadow of a list over the page. */
    lift: "0 10px 28px rgb(0 0 0 / .16)",
    /* What the page goes through to be seen behind a clear bar. It comes out pale or dark enough for the tabs, whatever picture is there. */
    glass: PALE, "glass-accent": DIM,
  },
  dark: {
    danger: "#ff8b9c", good: "#7ccb74", fresh: "#8db0ff", hard: "#f5b25c", badge: "#c22f4b", marker: "#7a5a12",
    takuan: "#cf8f0a", "way-import": "#477314", "way-playlist": "#905474", "way-hand": "#ccc8d3",
    /* A dark card hides a light shadow, so the list lifts with a darker one. */
    lift: "0 12px 32px rgb(0 0 0 / .55)",
    glass: DIM, "glass-accent": PALE,
  },
};

/** A shade of the accent color for the open page on a bar that has that color. Away from what is drawn on it, or it would read worse there. A theme in black and white has no way to go but closer. */
const accentMark = ({ accent, "on-accent": on }: Colors, mode: Mode) => mix("var(--accent)", 78, (mode === "light") === (contrast(accent, on) < 10) ? "black" : "white");

export const themeColors = (id: ThemeId, mode: Mode, graph: GraphId = DEFAULT_GRAPH): Record<string, string> => ({ ...THEMES[id][mode], "accent-mark": accentMark(THEMES[id][mode], mode), ...SHARED[mode], ...graphColors(graph, mode, THEMES[id][mode].surface) });

/** What is drawn over a video that fills the screen, and the menu of a player on the page. Dark whatever the page is, because it is all on black. */
const OVER_VIDEO = ["surface", "raised", "sunken", "line", "line-strong", "text", "muted", "accent", "on-accent", "accent-wash", "marker", "danger", "good", "takuan"];

/** What changes for whoever asked their phone or computer for more contrast: quiet text gets closer to the rest, edges and switches stand out, and the pale colors of the graphs get darker by day. */
export function stronger(id: ThemeId, mode: Mode, graph: GraphId = DEFAULT_GRAPH): Record<string, string> {
  const { muted, text, ...rest } = THEMES[id][mode];
  return {
    muted: mix(muted, 45, text), line: rest["line-strong"], "line-strong": muted,
    ...(mode === "light" && Object.fromEntries(GRAPHS[graph].light.map((color, i) => [`stat-${i + 1}`, mix(color, 80, "black")]))),
  };
}

export function themeCss(id: ThemeId, appearance: Appearance, graph: GraphId): string {
  const variables = (colors: Record<string, string>) => Object.entries(colors).map(([name, value]) => `--${name}:${value}`).join(";");
  // The logo is the mark of the app, so its jar keeps the first colors whatever the graphs have.
  const root = (mode: Mode) => `:root{color-scheme:${mode};${variables(themeColors(id, mode, graph))}}.logo-jar{${variables(graphColors(DEFAULT_GRAPH, mode, THEMES[id][mode].surface))}}`;
  const dark = themeColors(id, "dark");
  const page = appearance === "auto" ? `${root("light")}@media (prefers-color-scheme:dark){${root("dark")}}` : root(appearance);
  const more = (["light", "dark"] as const).filter((mode) => appearance === "auto" || appearance === mode)
    .map((mode) => `@media (prefers-contrast:more)${appearance === "auto" ? ` and (prefers-color-scheme:${mode})` : ""}{:root{${variables(stronger(id, mode, graph))}}}`).join("");
  return `${page}.screen[data-full],.player-panel{color-scheme:dark;${variables(Object.fromEntries(OVER_VIDEO.map((name) => [name, dark[name]!])))}}${more}`;
}

/** The color around the page, for the bars of the phone and the browser. One for each mode the page may be in. */
export const barColors = (id: ThemeId, appearance: Appearance): { mode: Mode; color: string }[] =>
  (["light", "dark"] as const).map((mode) => ({ mode, color: THEMES[id][appearance === "auto" ? mode : appearance].ground }));
