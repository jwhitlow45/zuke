import type { ReactNode } from "react";
import { useId } from "react";
import { levelOf, type MilestoneKind } from "@/lib/milestones";
import { C } from "@/lib/theme";
import { line } from "./Vessel";

/**
 * A badge for each milestone, on a 120 by 128 canvas around the point (60, 62).
 * The higher the number on it, the more there is to it: every level keeps what
 * the one before had and adds a piece. Drawn in the colors of the graphs, with
 * the outline of what fills up on Today. Crowns and stars are gold in all of them.
 */

const X = 60, Y = 62;
type Turn = (angle: number) => number;
/** An outline around the middle, `reach` away from it in each direction. */
const around = (reach: Turn, steps = 180) =>
  `M${Array.from({ length: steps }, (_, i) => { const a = (i / steps) * Math.PI * 2 - Math.PI / 2, r = reach(a); return `${(X + Math.cos(a) * r).toFixed(1)} ${(Y + Math.sin(a) * r).toFixed(1)}`; }).join("L")}Z`;
/** Round bumps, like the edge of a cookie. */
const scallops = (r: number, n: number, deep: number): Turn => (a) => r - deep + deep * 2 * Math.abs(Math.sin((n * (a + Math.PI / 2)) / 2)) ** 0.8;
/** Points, a little blunt. */
const points = (r: number, n: number, deep: number): Turn => (a) => { const t = Math.abs((((n * (a + Math.PI / 2)) / (Math.PI * 2)) % 1 + 1) % 1 - 0.5) * 2; return r - deep + deep * 2 * t ** 0.9; };
/** A square with round corners. */
const square = (r: number): Turn => (a) => (r * 0.95) / (Math.abs(Math.cos(a)) ** 4 + Math.abs(Math.sin(a)) ** 4) ** 0.25;
/** The same with the edge of a postage stamp. */
const stamp = (r: number, deep: number): Turn => (a) => square(r)(a) + deep * Math.cos(a * 24);

/** Each kind has a shape of its own from the first one on. */
const SHAPES: Record<MilestoneKind, { color: string; second: string; plain: Turn; edged: Turn; back: Turn; symbol: ReactNode }> = {
  days: {
    color: "var(--stat-3)", second: "var(--stat-2)", plain: () => 39, edged: scallops(39, 12, 2.6), back: scallops(46, 12, 3),
    symbol: <path d="M60 27C62 34 70 36 70 45A10 10 0 0 1 50 45C50 41 52 39 54 37C55 40 57 41 58 40C60 37 57 32 60 27Z" />,
  },
  hours: {
    color: "var(--stat-1)", second: "var(--stat-4)", plain: points(39.5, 8, 1.8), edged: points(41, 12, 3.6), back: points(48, 12, 4.4),
    symbol: <><circle cx={X} cy={41} r={10} /><path d="M60 35.5V41.5L64 44" fill="none" stroke={C.surface} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" /></>,
  },
  words: {
    color: "var(--stat-2)", second: "var(--stat-5)", plain: square(35), edged: stamp(36, 1.7), back: scallops(45.5, 8, 4.5),
    symbol: <path d="M52 31.5a2.5 2.5 0 0 1 2.5-2.5h11a2.5 2.5 0 0 1 2.5 2.5V50l-8-5.5L52 50Z" />,
  },
};

const leaf = (angle: number, side: 1 | -1) => {
  const a = (angle * Math.PI) / 180, x = X + side * Math.cos(a) * 52, y = Y + Math.sin(a) * 52;
  return <path key={`${side}${angle}`} d="M0 0C4 -5 11 -5 15 0C11 5 4 5 0 0Z" transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${side} 1) rotate(${angle - 78})`} />;
};
const star = (x: number, y: number, r: number) => <path key={`${x},${y}`} d={`M${x} ${y - r}Q${x + r * 0.18} ${y - r * 0.18} ${x + r} ${y}Q${x + r * 0.18} ${y + r * 0.18} ${x} ${y + r}Q${x - r * 0.18} ${y + r * 0.18} ${x - r} ${y}Q${x - r * 0.18} ${y - r * 0.18} ${x} ${y - r}Z`} />;

const LEAVES = [48, 24, 0, -24];
// Rounded, because the last digits of a cosine differ between the server and the browser.
const BEADS = Array.from({ length: 24 }, (_, i) => (i / 24) * Math.PI * 2).map((a) => [(X + Math.cos(a) * 27).toFixed(1), (Y + Math.sin(a) * 27).toFixed(1)] as const);

/** A round thousand as 1k, which is easier to read this small. */
const short = (n: number) => (n % 500 || n < 1000 ? n.toLocaleString("en") : `${n / 1000}k`);
const sizeOf = (text: string, tight: boolean) => (text.length > 4 ? 18 : text.length > 3 ? 21 : text.length > 2 && tight ? 22 : 26);

/** The surface of what fills it up, a little uneven. */
const surface = (y: number) => `M0 ${y}q15 -7 30 0t30 0t30 0t30 0V128H0Z`;

/** `share` under 1 is one still to be earned: only its outline, with something in it as far as it has come. `bare` leaves the number to the words beside it. */
export function Badge({ kind, count, size, share = 1, bare = false }: { kind: MilestoneKind; count: number; size: number; share?: number; bare?: boolean }) {
  const clip = useId(), level = levelOf(kind, count), { color, second, plain, edged, back, symbol } = SHAPES[kind];
  const shape = around(level >= 2 ? edged : plain);
  const outline = { ...line, strokeWidth: bare ? 5 : 3.5 };
  const frame = { viewBox: "0 0 120 128", width: size, height: (size * 128) / 120, "aria-hidden": true, className: "badge" } as const;
  if (share < 1) return (
    <svg {...frame}>
      <clipPath id={clip}><path d={shape} /></clipPath>
      <g clipPath={`url(#${clip})`}><rect width={120} height={128} fill={C.sunken} />{share > 0 && <path d={surface(104 - 84 * share)} fill={color} opacity={0.5} />}</g>
      <path d={shape} {...outline} stroke={C.muted} />
      <text x={X} y={Y} dy=".36em" textAnchor="middle" fontSize={sizeOf(short(count), false) + 4} fontWeight={750} letterSpacing="-0.04em" fill={C.text}>{short(count)}</text>
    </svg>
  );
  return (
    <svg {...frame}>
      {level >= 3 && <g fill={level >= 8 ? color : second}><path d="M42 84L29 121L43 116L51 126L62 92Z" {...outline} fill={undefined} /><path d="M78 84L91 121L77 116L69 126L58 92Z" {...outline} fill={undefined} /></g>}
      {level >= 5 && <g fill="var(--stat-5)" stroke={C.text} strokeWidth={2.2} strokeLinejoin="round">{([1, -1] as const).flatMap((side) => LEAVES.map((a) => leaf(a, side)))}</g>}
      {level >= 4 && <path d={around(back)} {...outline} fill={second} transform={`rotate(${kind === "words" ? 22.5 : 15} ${X} ${Y})`} />}
      <path d={shape} {...outline} fill={color} />
      <circle cx={X} cy={Y} r={kind === "words" ? 30 : 31} fill={C.surface} />
      {level >= 7 && <g fill={color}>{BEADS.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r={1.5} />)}</g>}
      {bare ? <g fill={color} stroke="none" transform={`translate(${X} ${Y}) scale(1.75) translate(${-X} -40)`}>{symbol}</g> : (
        <>
          <g fill={color} transform={`translate(${X} 47) scale(.82) translate(${-X} -40)`}>{symbol}</g>
          <text x={X} y={82} textAnchor="middle" fontSize={sizeOf(short(count), level >= 7)} fontWeight={750} letterSpacing="-0.04em" fill={C.text}>{short(count)}</text>
        </>
      )}
      {level >= 6 && <path d="M41 25L37 6L49 14L60 2L71 14L83 6L79 25Z" {...outline} fill="var(--takuan)" />}
      {level >= 9 && <g fill="var(--takuan)" stroke={C.text} strokeWidth={1.6} strokeLinejoin="round">{star(12, 22, 9)}{star(108, 22, 9)}{star(20, 108, 6.5)}{star(100, 108, 6.5)}</g>}
    </svg>
  );
}
