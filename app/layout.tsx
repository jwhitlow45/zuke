import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { currentUser } from "@/lib/session";
import { vesselInfo } from "@/lib/vessels";
import { Stage } from "@/components/Stage";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  // The page itself reports a database that is down. An icon is no reason to fail.
  const user = await currentUser().catch(() => null);
  const icons = `/icons/${vesselInfo(user?.vessel ?? "jar").id}`;
  return {
    title: "Zuke",
    description: "Immersion tracking for language learners",
    appleWebApp: { capable: true, title: "Zuke", statusBarStyle: "default" },
    icons: { icon: { url: `${icons}/icon.svg`, type: "image/svg+xml" }, apple: `${icons}/180.png` },
    manifest: `${icons}/manifest.webmanifest`,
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
        {children}
        <Stage />
      </body>
    </html>
  );
}
