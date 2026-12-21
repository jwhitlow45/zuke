import type { MetadataRoute } from "next";

/** Installing Zuke on Android adds it to the share sheet, so a YouTube video can be sent straight to the log page. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Zuke",
    short_name: "Zuke",
    description: "Immersion tracking for language learners",
    start_url: "/",
    display: "standalone",
    background_color: "#f4f1ea",
    theme_color: "#f4f1ea",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    share_target: { action: "/log", method: "GET", params: { title: "title", text: "text", url: "url" } },
  } as MetadataRoute.Manifest;
}
