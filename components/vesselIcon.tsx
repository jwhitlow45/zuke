import { createHash } from "node:crypto";
import { ImageResponse } from "next/og";
import { C } from "@/lib/theme";
import { DEFAULT_GRAPH, DEFAULT_THEME, isGraph, isTheme, themeColors, type GraphId, type ThemeId } from "@/lib/themes";
import type { VesselId } from "@/lib/vessels";
import { DRAWINGS, line } from "./Vessel";

/** The colors somebody chose, which their icons are drawn in too. */
export type IconLook = { theme: ThemeId; graph: GraphId };
const FIRST_LOOK: IconLook = { theme: DEFAULT_THEME, graph: DEFAULT_GRAPH };
/** Picked by hand, and the same as in the browser stores, so they are not worked out like the rest. */
const FIRST_COLORS = { surface: "#4a5bd0", sunken: "#7f8ce0", upper: "#e8a200", lower: "#e0475f" };

const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const alike = (a: string, b: string) => Math.hypot(...parts(a).map((c, i) => c - parts(b)[i]!)) < 60;

/** An icon has one look by day and by night and on every background, so these stand in for the page's colors. */
function iconColors({ theme, graph }: IconLook): Record<string, string> {
  const outline = { text: "#ffffff", muted: "#ffffff" };
  if (theme === DEFAULT_THEME && graph === DEFAULT_GRAPH) return { ...outline, ...FIRST_COLORS };
  const day = themeColors(theme, "light", graph), tile = day.accent!;
  const paler = `#${parts(tile).map((c) => Math.round(c + (255 - c) * 0.3).toString(16).padStart(2, "0")).join("")}`;
  // The graph's main color and its second, unless what they lie against is nearly the same.
  const lower = day[alike(tile, day["stat-1"]!) ? "stat-3" : "stat-1"]!, upper = day[alike(paler, day["stat-2"]!) ? "stat-4" : "stat-2"]!;
  return { ...outline, surface: tile, sunken: paler, upper, lower };
}

/**
 * The chosen drawing on a solid tile. A tab shows it at 16 pixels, so there it
 * fills the tile. A phone may crop the tile to a circle, so there it does not.
 */
export async function iconSvg(id: VesselId, place: "tab" | "phone", look = FIRST_LOOK): Promise<string> {
  // Next refuses this import at the top of a file.
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { body, top, bottom, view = [0, 208], inside, over } = DRAWINGS[id];
  const [viewTop, viewHeight] = view;
  const fill = (from: number) => top + (bottom - top) * from;
  const side = Math.max(160, viewHeight) * (place === "tab" ? 1.1 : 1.36);
  const [left, topEdge] = [80 - side / 2, viewTop + viewHeight / 2 - side / 2];
  const svg = renderToStaticMarkup(
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`${left} ${topEdge} ${side} ${side}`}>
      <rect x={left} y={topEdge} width={side} height={side} rx={place === "tab" ? side * 0.2 : 0} fill={C.surface} />
      <clipPath id="body"><path d={body} /></clipPath>
      <g clipPath="url(#body)">
        <rect width="160" height="208" fill={C.sunken} />
        <rect width="160" y={fill(0.4)} height="208" fill="var(--upper)" />
        <rect width="160" y={fill(0.72)} height="208" fill="var(--lower)" />
        {inside}
      </g>
      <path d={body} {...line} />
      {over?.(true)}
    </svg>,
  );
  const colors = iconColors(look);
  return svg
    // Every thin line gets thicker by the same amount, to survive being 16 pixels wide.
    .replace(/stroke-width="([\d.]+)"/g, (whole, width: string) => (Number(width) < 6 ? `stroke-width="${Number(width) * 1.7}"` : whole))
    .replace(/var\(--([a-z-]+)\)/g, (_, name: string) => colors[name] ?? "#ffffff");
}

/** For the places that take no SVG: home screens and browser extensions. */
export async function iconPng(id: VesselId, place: "tab" | "phone", size: number, headers?: HeadersInit, look = FIRST_LOOK): Promise<Response> {
  const svg = await iconSvg(id, place, look);
  return new ImageResponse(<img alt="" width={size} height={size} src={`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`} />, { width: size, height: size, headers });
}

const versions = new Map<string, Promise<string>>();

/**
 * What follows the path of an icon: the colors, and a short fingerprint of the
 * drawing. Phones and browsers keep an icon for as long as its address stays
 * the same, so a new drawing needs a new address to be fetched at all.
 */
export async function iconQuery(id: VesselId, look: IconLook): Promise<string> {
  const colors = `theme=${look.theme}&graph=${look.graph}`, key = `${id} ${colors}`;
  let version = versions.get(key);
  if (!version) {
    version = Promise.all([iconSvg(id, "tab", look), iconSvg(id, "phone", look)]).then((drawn) => createHash("sha256").update(drawn.join("")).digest("hex").slice(0, 10));
    versions.set(key, version);
  }
  return `?${colors}&v=${await version}`;
}

/** Reads those colors back. An address without them, such as the browser extension's, gets the first look. */
export function lookFrom(query: URLSearchParams): IconLook {
  const theme = query.get("theme"), graph = query.get("graph");
  return { theme: isTheme(theme) ? theme : DEFAULT_THEME, graph: isGraph(graph) ? graph : DEFAULT_GRAPH };
}
