import { iconPng, iconSvg } from "@/components/vesselIcon";
import { isVessel } from "@/lib/vessels";

/**
 * The tab icon and the home screen icon for each thing a person can choose to
 * fill. They are drawn on request from the dashboard's own drawings, so a new
 * drawing has icons at once.
 */

const SIZES = [180, 192, 512];

export async function GET(_: Request, { params }: { params: Promise<{ vessel: string; file: string }> }) {
  const { vessel, file } = await params;
  if (!isVessel(vessel)) return new Response("Not found", { status: 404 });
  const headers = { "Cache-Control": "public, max-age=86400" };
  if (file === "icon.svg") return new Response(await iconSvg(vessel, "tab"), { headers: { ...headers, "Content-Type": "image/svg+xml" } });
  // For the browser extension, which cannot use an SVG in the toolbar.
  if (file === "tab.png") return iconPng(vessel, "tab", 96, headers);
  const size = Number(/^(\d+)\.png$/.exec(file)?.[1]);
  if (!SIZES.includes(size)) return new Response("Not found", { status: 404 });
  return iconPng(vessel, "phone", size, headers);
}
