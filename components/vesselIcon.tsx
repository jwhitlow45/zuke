import { createHash } from "node:crypto";
import { ImageResponse } from "next/og";
import { C, CATEGORY_COLOR } from "@/lib/theme";
import type { VesselId } from "@/lib/vessels";
import { DRAWINGS, line } from "./Vessel";

/** An icon has one look on every background, so these stand in for the page's colors. */
const ICON_COLORS: Record<string, string> = { text: "#ffffff", surface: "#4a5bd0", sunken: "#7f8ce0", muted: "#ffffff", takuan: "#e8a200", ume: "#e0475f" };

/**
 * The chosen drawing on a solid tile. A tab shows it at 16 pixels, so there it
 * fills the tile. A phone may crop the tile to a circle, so there it does not.
 */
export async function iconSvg(id: VesselId, place: "tab" | "phone"): Promise<string> {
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
        <rect width="160" y={fill(0.4)} height="208" fill={CATEGORY_COLOR.listening} />
        <rect width="160" y={fill(0.72)} height="208" fill={CATEGORY_COLOR.reading} />
        {inside}
      </g>
      <path d={body} {...line} />
      {over?.(true)}
    </svg>,
  );
  return svg
    // Every thin line gets thicker by the same amount, to survive being 16 pixels wide.
    .replace(/stroke-width="([\d.]+)"/g, (whole, width: string) => (Number(width) < 6 ? `stroke-width="${Number(width) * 1.7}"` : whole))
    .replace(/var\(--([a-z-]+)\)/g, (_, name: string) => ICON_COLORS[name] ?? "#ffffff");
}

/** For the places that take no SVG: home screens and browser extensions. */
export async function iconPng(id: VesselId, place: "tab" | "phone", size: number, headers?: HeadersInit): Promise<Response> {
  const svg = await iconSvg(id, place);
  return new ImageResponse(<img alt="" width={size} height={size} src={`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`} />, { width: size, height: size, headers });
}

const versions = new Map<VesselId, Promise<string>>();

/**
 * A short fingerprint of the drawing, added to icon addresses. Phones and
 * browsers keep an icon for as long as its address stays the same, so a new
 * drawing needs a new address to be fetched at all.
 */
export function iconVersion(id: VesselId): Promise<string> {
  let version = versions.get(id);
  if (!version) {
    version = Promise.all([iconSvg(id, "tab"), iconSvg(id, "phone")]).then((drawn) => createHash("sha256").update(drawn.join("")).digest("hex").slice(0, 10));
    versions.set(id, version);
  }
  return version;
}
