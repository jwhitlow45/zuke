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

/** The same in every theme: a kind of immersion keeps its color, and red still means trouble. */
const SHARED: Record<Mode, Record<string, string>> = {
  light: {
    danger: "#b3263f", good: "#2c6e28", badge: "#c22f4b", marker: "#ffd978",
    nasu: "#4a5bd0", takuan: "#e8a200", ume: "#d8405a", shiba: "#b06fd8", kyuri: "#3f8f3a", nozawana: "#477314", narazuke: "#793942", daikon: "#a09ca7",
    /* The shadow of a list over the page. */
    lift: "0 10px 28px rgb(0 0 0 / .16)",
  },
  dark: {
    danger: "#ff8b9c", good: "#7ccb74", badge: "#c22f4b", marker: "#7a5a12",
    nasu: "#6f80ee", takuan: "#cf8f0a", ume: "#e25f78", shiba: "#a874d8", kyuri: "#4a9c44", nozawana: "#477314", narazuke: "#824767", daikon: "#ccc8d3",
    /* A dark card hides a light shadow, so the list lifts with a darker one. */
    lift: "0 12px 32px rgb(0 0 0 / .55)",
  },
};

export const themeColors = (id: ThemeId, mode: Mode): Record<string, string> => ({ ...THEMES[id][mode], ...SHARED[mode] });

/** What is drawn over a video that fills the screen. Dark whatever the page is, because it is all on black. */
const OVER_VIDEO = ["surface", "raised", "sunken", "line", "line-strong", "text", "muted", "accent", "on-accent", "accent-wash", "marker", "danger", "good", "takuan"];

export function themeCss(id: ThemeId, appearance: Appearance): string {
  const variables = (colors: Record<string, string>) => Object.entries(colors).map(([name, value]) => `--${name}:${value}`).join(";");
  const root = (mode: Mode) => `:root{color-scheme:${mode};${variables(themeColors(id, mode))}}`;
  const dark = themeColors(id, "dark");
  const page = appearance === "auto" ? `${root("light")}@media (prefers-color-scheme:dark){${root("dark")}}` : root(appearance);
  return `${page}.screen[data-full]{color-scheme:dark;${variables(Object.fromEntries(OVER_VIDEO.map((name) => [name, dark[name]!])))}}`;
}

/** The color around the page, for the bars of the phone and the browser. One for each mode the page may be in. */
export const barColors = (id: ThemeId, appearance: Appearance): { mode: Mode; color: string }[] =>
  (["light", "dark"] as const).map((mode) => ({ mode, color: THEMES[id][appearance === "auto" ? mode : appearance].ground }));
