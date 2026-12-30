import { Pour } from "@/components/Vessel";
import { IS_THERE } from "@/lib/lost";
import { chosenTheme, chosenVessel } from "@/lib/session";
import { barColors, themeCss } from "@/lib/themes";

/**
 * What a browser shows in place of any page while Zuke cannot be reached. It
 * is kept ahead of time (see app/sw.js/route.ts), so all of it is in this one
 * answer: nothing else could be fetched by then.
 */

const STYLES = `
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%;background:var(--ground)}
body{margin:0;background:var(--ground);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
.top-edge{display:none}
@supports (-webkit-touch-callout:none){.top-edge{display:block;position:fixed;inset:0 0 auto;height:12px;background:var(--ground)}}
main{display:grid;place-content:center;justify-items:center;min-height:100dvh;padding:24px 24px 12vh;text-align:center}
h1{margin:22px 0 6px;font-size:24px;line-height:1.2;letter-spacing:-.015em;text-wrap:balance}
p{max-width:340px;margin:0;color:var(--muted);text-wrap:balance}
.filling-drawing{overflow:visible;transform-origin:50% 100%}
.filling-liquid{transform:translateY(calc(var(--empty)*.78))}
.filled .filling-liquid{transform:translateY(-8px)}
@media (prefers-reduced-motion:no-preference){
.filling-liquid{transition:transform .5s cubic-bezier(.35,0,.3,1)}
.filling-waves{animation:waves 1.8s linear infinite}
.asking .filling-drawing{animation:ask .6s}
.filled .filling-drawing{animation:full .4s .3s}
}
@keyframes waves{to{transform:translateX(80px)}}
@keyframes ask{30%{transform:scale(1.05,.95)}60%{transform:translateY(-3px) scale(.98,1.03)}}
@keyframes full{30%{transform:scale(1.12,.88)}65%{transform:translateY(-7px) scale(.92,1.1)}}
`;

/** Asks every few seconds, and at once when there is a reason to. Opened by its own address, it has no page to bring back. */
const SCRIPT = `
const why = document.getElementById("why"), looks = document.body.classList;
let wait, asking = false;
${IS_THERE}
const tell = () => { why.textContent = navigator.onLine ? "It may be down or on a different\\u00a0network." : "This device is\\u00a0offline."; };
async function ask() {
  tell();
  if (asking) return;
  asking = true;
  clearTimeout(wait);
  looks.add("asking");
  setTimeout(() => looks.remove("asking"), 700);
  const there = await isThere();
  asking = false;
  if (!there) { wait = setTimeout(ask, 3000); return; }
  looks.add("filled");
  setTimeout(() => location.pathname === "/offline" ? location.replace("/") : location.reload(), 650);
}
addEventListener("online", ask);
addEventListener("offline", tell);
document.addEventListener("visibilitychange", () => { if (!document.hidden) ask(); });
ask();
`;

export async function GET() {
  const { theme, appearance, graph } = await chosenTheme();
  // Next refuses this import at the top of a file.
  const { renderToStaticMarkup } = await import("react-dom/server");
  const page = renderToStaticMarkup(
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        {barColors(theme, appearance).map(({ mode, color }) => <meta key={mode} name="theme-color" media={`(prefers-color-scheme: ${mode})`} content={color} />)}
        <title>Zuke</title>
        <style dangerouslySetInnerHTML={{ __html: themeCss(theme, appearance, graph) + STYLES }} />
      </head>
      <body>
        <div className="top-edge" />
        <main>
          <Pour id={await chosenVessel()} clip="body" size={112} />
          <h1>Zuke could not be reached</h1>
          <p id="why" />
          <p>This page will load once it{"\u00a0"}reconnects.</p>
        </main>
        <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />
      </body>
    </html>,
  );
  return new Response(`<!DOCTYPE html>${page}`, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } });
}
