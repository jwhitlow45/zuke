import { ImageResponse } from "next/og";
import { iconSvg } from "@/components/vesselIcon";
import { isVessel } from "@/lib/vessels";

/**
 * The tab icon, the home screen icon, and the details a phone needs to install
 * Zuke, for each thing a person can choose to fill. They are drawn on request
 * from the dashboard's own drawings, so a new drawing has icons at once.
 */

const SIZES = [180, 192, 512];

/** Installing Zuke on Android adds it to the share sheet, so a YouTube video can be sent straight to the log page. */
const manifest = (vessel: string) => ({
  // Stays the same whatever the icon is, so phones update the app they have.
  id: "/",
  name: "Zuke",
  short_name: "Zuke",
  description: "Immersion tracking for language learners",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#f4f1ea",
  theme_color: "#f4f1ea",
  icons: [
    { src: `/icons/${vessel}/192.png`, sizes: "192x192", type: "image/png" },
    { src: `/icons/${vessel}/512.png`, sizes: "512x512", type: "image/png" },
    { src: `/icons/${vessel}/512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
  share_target: { action: "/log", method: "GET", params: { title: "title", text: "text", url: "url" } },
});

export async function GET(_: Request, { params }: { params: Promise<{ vessel: string; file: string }> }) {
  const { vessel, file } = await params;
  if (!isVessel(vessel)) return new Response("Not found", { status: 404 });
  const headers = { "Cache-Control": "public, max-age=86400" };
  if (file === "manifest.webmanifest") return Response.json(manifest(vessel), { headers: { ...headers, "Content-Type": "application/manifest+json" } });
  if (file === "icon.svg") return new Response(await iconSvg(vessel, "tab"), { headers: { ...headers, "Content-Type": "image/svg+xml" } });
  const size = Number(/^(\d+)\.png$/.exec(file)?.[1]);
  if (!SIZES.includes(size)) return new Response("Not found", { status: 404 });
  const svg = await iconSvg(vessel, "phone");
  // iPhones and Android take only PNG for the home screen.
  return new ImageResponse(<img alt="" width={size} height={size} src={`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`} />, { width: size, height: size, headers });
}
