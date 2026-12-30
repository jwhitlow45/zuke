import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

/**
 * Inline styles are how every component here is styled, so they stay allowed.
 * Next also injects inline bootstrap scripts whose contents change per request.
 * The only outside code is YouTube's player, which the Watch page needs.
 */
const policy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://www.youtube.com${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://i.ytimg.com https://i.scdn.co",
  "font-src 'self'",
  `connect-src 'self'${isDev ? " ws:" : ""}`,
  // Browsers other than Safari play a stream by building it up in memory.
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const config: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // A page that cannot be fetched waits until it can. Otherwise the whole page is loaded again, which ends a video and gets no further.
  experimental: { useOffline: true },
  // kuromoji reads its dictionary from files at run time, which tracing imports cannot find.
  serverExternalPackages: ["kuromoji"],
  outputFileTracingIncludes: { "/api/[[...route]]": ["./node_modules/kuromoji/dict/*.dat.gz"] },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: policy },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // YouTube's player refuses to run when the page sends no referrer at all.
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        // Nothing in here is a page. Files of flashcards come from whoever made the deck, and pictures from the media server. Opened by itself, a drawing could run scripts as a page of Zuke.
        source: "/api/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" },
          // Browsers keep pictures for a month. Signing out empties that only over https, so what is kept counts for the session it was sent to.
          { key: "Vary", value: "Cookie" },
        ],
      },
    ];
  },
};

export default config;
