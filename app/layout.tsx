import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { chosenTheme, chosenVessel } from "@/lib/session";
import { isDesktop } from "@/lib/desktop";
import { barColors, themeCss } from "@/lib/themes";
import { iconQuery } from "@/components/vesselIcon";
import { OfflinePage } from "@/components/OfflinePage";
import { Stage } from "@/components/Stage";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const vessel = await chosenVessel();
  const icons = `/icons/${vessel}`;
  const look = await iconQuery(vessel, await chosenTheme());
  return {
    title: { default: "Zuke", template: "%s \u00b7 Zuke" },
    // The browser extension recognizes a Zuke by this.
    applicationName: "Zuke",
    description: "Immersion tracking for language learners",
    appleWebApp: { capable: true, title: "Zuke", statusBarStyle: "default" },
    icons: { icon: { url: `${icons}/icon.svg${look}`, type: "image/svg+xml" }, apple: `${icons}/180.png${look}` },
  };
}

export async function generateViewport(): Promise<Viewport> {
  const { theme, appearance } = await chosenTheme();
  return {
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
    themeColor: barColors(theme, appearance).map(({ mode, color }) => ({ media: `(prefers-color-scheme: ${mode})`, color })),
  };
}

// Every page depends on who is signed in, so none can be built ahead of time.
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { theme, appearance, graph } = await chosenTheme();
  return (
    <html lang="en">
      <head><style id="theme" dangerouslySetInnerHTML={{ __html: themeCss(theme, appearance, graph) }} /></head>
      <body>
        {/* Moved into the head by React. Without credentials the browser asks for it as nobody in particular, and gets a jar. */}
        <link rel="manifest" href="/app.webmanifest" crossOrigin="use-credentials" />
        <div className="top-edge" />
        {children}
        <Stage />
        {/* The desktop app has its own server beside it. */}
        {process.env.NODE_ENV === "production" && !isDesktop() && <OfflinePage />}
        {/* Where say() puts its words. Safari styles a whole page anew when something joins it at this level, so it is here from the start. */}
        <div className="spoken sr-only" role="status" />
      </body>
    </html>
  );
}
