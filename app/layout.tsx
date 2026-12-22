import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { chosenVessel } from "@/lib/session";
import { iconVersion } from "@/components/vesselIcon";
import { Stage } from "@/components/Stage";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const vessel = await chosenVessel();
  const icons = `/icons/${vessel}`;
  const v = `?v=${await iconVersion(vessel)}`;
  return {
    title: "Zuke",
    // The browser extension recognizes a Zuke by this.
    applicationName: "Zuke",
    description: "Immersion tracking for language learners",
    appleWebApp: { capable: true, title: "Zuke", statusBarStyle: "default" },
    icons: { icon: { url: `${icons}/icon.svg${v}`, type: "image/svg+xml" }, apple: `${icons}/180.png${v}` },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f1ea" },
    { media: "(prefers-color-scheme: dark)", color: "#131117" },
  ],
};

// Every page depends on who is signed in, so none can be built ahead of time.
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {/* Moved into the head by React. Without credentials the browser asks for it as nobody in particular, and gets a jar. */}
        <link rel="manifest" href="/app.webmanifest" crossOrigin="use-credentials" />
        <div className="top-edge" />
        {children}
        <Stage />
      </body>
    </html>
  );
}
