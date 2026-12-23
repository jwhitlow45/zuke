import { chosenTheme, chosenVessel } from "@/lib/session";
import { barColors } from "@/lib/themes";
import { iconQuery } from "@/components/vesselIcon";

/**
 * What a phone needs to install Zuke. One address for everybody, whatever they
 * fill: Android looks here again after installing, and when an address inside
 * has changed, it gives the app on the home screen its new icon.
 */
export async function GET() {
  const vessel = await chosenVessel();
  const icons = `/icons/${vessel}`;
  const { theme, appearance, graph } = await chosenTheme();
  const { color } = barColors(theme, appearance)[0]!;
  const look = await iconQuery(vessel, { theme, graph });
  const manifest = {
    // Stays the same whatever the icon is, so phones update the app they have.
    id: "/",
    name: "Zuke",
    short_name: "Zuke",
    description: "Immersion tracking for language learners",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: color,
    theme_color: color,
    icons: [
      { src: `${icons}/192.png${look}`, sizes: "192x192", type: "image/png" },
      { src: `${icons}/512.png${look}`, sizes: "512x512", type: "image/png" },
      { src: `${icons}/512.png${look}`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Adds Zuke to Android's share sheet, so a YouTube video can be sent straight to the log page.
    share_target: { action: "/log", method: "GET", params: { title: "title", text: "text", url: "url" } },
  };
  return Response.json(manifest, { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "private, no-cache" } });
}
