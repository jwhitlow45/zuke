import type { ReactNode } from "react";
import { useCallback, useId } from "react";
import { CATEGORIES, type Category } from "@/lib/categories";
import { duration } from "@/lib/format";
import { C, CATEGORY_COLOR } from "@/lib/theme";
import { vesselInfo, vesselsFor, type VesselId } from "@/lib/vessels";

type Totals = Record<Category, number>;

/**
 * One drawing, on a 160 by 208 canvas.
 *
 * `body` is a closed outline that the layers are clipped to, and they rise from
 * `bottom` to `top`. `inside` is drawn over the layers but clipped too. `over`
 * is drawn last and is told when the goal is met. `view` crops the canvas for
 * drawings that are wider than tall, so they do not carry empty space around.
 */
type Drawing = { body: string; top: number; bottom: number; view?: [top: number, height: number]; inside?: ReactNode; over?: (full: boolean) => ReactNode };

export const line = { fill: "none", stroke: C.text, strokeWidth: 3.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const faint = { ...line, strokeWidth: 2.5, opacity: 0.35 } as const;
const solid = { ...line, fill: C.surface } as const;
const steam = <path d="M58 46c-7-8 7-12 0-22M80 42c-7-8 7-12 0-22M102 46c-7-8 7-12 0-22" {...faint} />;
/** An outlined tube rather than a single line. It starts just outside the body, so the two outlines meet. */
const handle = (d: string) => <><path d={d} {...line} strokeLinecap="butt" strokeWidth={16} /><path d={d} {...line} strokeLinecap="butt" stroke={C.surface} strokeWidth={9} /></>;
const dot = (x: number, y: number, r: number, fill: string = C.text) => <circle key={`${x},${y}`} cx={x} cy={y} r={r} fill={fill} />;

export const DRAWINGS: Record<VesselId, Drawing> = {
  // A wide mouth and a short neck. A narrow one reads as a medicine bottle.
  jar: {
    body: "M26 68V74C26 80 14 82 14 94V180Q14 202 36 202H124Q146 202 146 180V94C146 82 134 80 134 74V68Z", top: 78, bottom: 202, view: [40, 166],
    over: () => <><rect x="22" y="44" width="116" height="24" rx="6" {...solid} /><path d="M40 50v12M56 50v12M72 50v12M88 50v12M104 50v12M120 50v12" {...faint} /></>,
  },
  // Centered on the cup itself. With the handle counted, it looks pushed to the left.
  mug: {
    body: "M36 90H124V168Q124 192 100 192H60Q36 192 36 168Z", top: 96, bottom: 192, view: [46, 152],
    over: () => <><g transform="translate(0 32)">{steam}</g>{handle("M125 112H130Q150 112 150 132V140Q150 160 130 160H125")}</>,
  },
  // Three equal sides bowed out a little, with three equal corners, like one pressed by hand.
  onigiri: {
    body: "M26.47 175.92A353.08 353.08 0 0 0 133.53 175.92A26.48 26.48 0 0 0 154.19 140.13A353.08 353.08 0 0 0 100.66 47.41A26.48 26.48 0 0 0 59.34 47.41A353.08 353.08 0 0 0 5.81 140.13A26.48 26.48 0 0 0 26.47 175.92Z", top: 37.49, bottom: 180, view: [31, 155],
    // A fixed color, since seaweed that turned white in dark mode would read as a gap. Its bottom follows the curve of the base.
    over: () => <path d="M54 179.04V134Q54 126 62 126H98Q106 126 106 134V179.04A353.08 353.08 0 0 1 54 179.04Z" {...line} fill="#24382e" />,
  },
  ramen: {
    body: "M10 94H150C150 138 126 172 104 178H56C34 172 10 138 10 94Z", top: 96, bottom: 178, view: [8, 188],
    inside: <path d="M10 112H150" {...faint} />,
    over: () => <><path d="M56 178V190H104V178" {...line} /><path d="M92 92L128 14M106 92L146 22" {...line} /><path d="M34 82c-7-8 7-12 0-22M58 78c-7-8 7-12 0-22" {...faint} /></>,
  },
  daruma: {
    body: "M80 20C126 20 152 60 152 112C152 164 122 194 80 194C38 194 8 164 8 112C8 60 34 20 80 20Z", top: 20, bottom: 194, view: [12, 188],
    inside: <path d="M34 150Q48 172 66 178M126 150Q112 172 94 178M80 150V176M68 163H92" {...faint} opacity={0.5} />,
    // The custom: paint one eye when setting a goal, and the other on reaching it.
    over: (full) => (
      <>
        <path d="M80 52C112 46 130 66 126 92C122 118 102 126 80 126C58 126 38 118 34 92C30 66 48 46 80 52Z" {...solid} />
        <circle cx="60" cy="86" r="13" {...solid} /><circle cx="100" cy="86" r="13" {...solid} />
        {dot(60, 86, 7)}{full && dot(100, 86, 7)}
        <path d="M44 68Q56 58 70 66M116 68Q104 58 90 66" {...line} strokeWidth={5} />
        <path d="M70 110Q80 117 90 110" {...line} />
      </>
    ),
  },
  onggi: {
    body: "M50 50C40 62 9.5 90 14 126C18 158 38 188 56 194H104C122 188 142 158 146 126C150.5 90 120 62 110 50Z", top: 60, bottom: 194,
    inside: <path d="M6 112q12-11 25 0t25 0t25 0t25 0t25 0t25 0M6 124q12-11 25 0t25 0t25 0t25 0t25 0t25 0" {...faint} />,
    over: () => <><path d="M32 58H128V50Q128 42 118 42H42Q32 42 32 50Z" {...solid} /><path d="M66 42V34Q66 26 74 26H86Q94 26 94 34V42" {...solid} /></>,
  },
  bao: {
    body: "M12 150C8 100 42 66 70 58C68 42 92 42 90 58C118 66 152 100 148 150C146 176 120 182 80 182C40 182 14 176 12 150Z", top: 48, bottom: 182, view: [40, 148],
    over: () => <path d="M80 62C70 76 50 84 40 106M80 62C76 80 66 92 64 114M80 62C84 80 94 92 96 114M80 62C90 76 110 84 120 106" {...line} strokeWidth={2.5} opacity={0.55} />,
  },
  "bubble-tea": {
    body: "M32 66H128L115 186Q114 196 104 196H56Q46 196 45 186Z", top: 70, bottom: 196,
    inside: <>{[[56, 184], [72, 187], [88, 184], [104, 187], [64, 171], [80, 173], [97, 170]].map(([x, y]) => dot(x!, y!, 7.5, "#2a1a14"))}</>,
    over: () => <><path d="M32 66C32 41 54 30 80 30C106 30 128 41 128 66" {...line} /><path d="M26 66H134" {...line} strokeWidth={5} /><path d="M85.35 63.5L96 6" {...line} strokeWidth={9} /></>,
  },
  phin: {
    body: "M36 104H124L115 188Q114 198 104 198H56Q46 198 45 188Z", top: 110, bottom: 198, view: [32, 172],
    over: () => <><path d="M50 98V58H110V98Z" {...solid} /><path d="M26 101H134" {...line} strokeWidth={6} /><path d="M44 56H116" {...line} strokeWidth={5} /><circle cx="80" cy="45" r="7" {...solid} />{[62, 74, 86, 98].map((x) => dot(x, 80, 2.2, C.muted))}</>,
  },
  coconut: {
    body: "M34 67.2C17.2 80.4 8 104 8 126C8 168 40 196 80 196C120 196 152 168 152 126C152 104 142.8 80.4 126 67.2Z", top: 68, bottom: 196,
    inside: <path d="M30 130q4 18 14 28M48 116q2 12 8 20M126 108q2 22-8 38M104 150q-6 14-14 20M72 160q-2 8-8 12" {...faint} />,
    over: () => <><ellipse cx="80" cy="72" rx="49" ry="14" {...solid} /><path d="M88 72L104 24L126 16" {...line} strokeWidth={7} /></>,
  },
  chai: {
    body: "M26 64H134L117 186Q115 198 104 198H56Q45 198 43 186Z", top: 70, bottom: 198,
    inside: <path d="M20 92H140M20 102H140M20 166H140" {...faint} />,
    over: () => <>{steam}<path d="M22 64H138" {...line} strokeWidth={6} /></>,
  },
  taco: {
    body: "M8 158C8 100 40 66 80 66C120 66 152 100 152 158Q152 170 140 170H20Q8 170 8 158Z", top: 66, bottom: 170, view: [50, 126],
    inside: <>{[[44, 128], [70, 104], [98, 122], [122, 142], [74, 146], [36, 150], [108, 96]].map(([x, y]) => dot(x!, y!, 2.6, C.muted))}</>,
    over: () => <path d="M11.2 128C-5.5 128.3 7.1 93.3 19.7 104.4C1.2 100 25 67.8 34.5 84.3C16.9 73.2 52.6 50 55.5 70.6C42.7 53 85.3 44.9 80 66C74.7 44.9 117.3 53 104.5 70.6C107.4 50 143.1 73.2 125.5 84.3C135 67.8 158.8 100 140.3 104.4C152.9 93.3 165.5 128.3 148.8 128" {...line} />,
  },
  mate: {
    body: "M64 54C58 68 14 90 14 126C14 168 44 196 80 196C116 196 146 168 146 126C146 90 102 68 96 54Z", top: 64, bottom: 196,
    inside: <path d="M8 128q12-11 24 0t24 0t24 0t24 0t24 0t24 0" {...faint} />,
    over: () => <><path d="M92 46L112 10L132 6" {...line} strokeWidth={6} /><rect x="46" y="46" width="68" height="18" rx="7" {...solid} /></>,
  },
  baguette: {
    body: "M80 6C106 6 114 42 114 104C114 166 106 202 80 202C54 202 46 166 46 104C46 42 54 6 80 6Z", top: 6, bottom: 202,
    over: () => <path d="M64 50Q86 46 96 32M60 82Q88 78 101 62M59 114Q88 110 102 94M60 146Q88 142 101 126M64 176Q84 172 97 158" {...line} strokeWidth={3} opacity={0.6} />,
  },
  gelato: {
    body: "M80 12C114 12 132 40 132 70C132 80 130.4 82 122 95Q117.8 101.5 113.6 101.5L85 194Q80 204 75 194L46.4 101.5Q42.2 101.5 38 95C29.6 82 28 80 28 70C28 40 46 12 80 12Z", top: 12, bottom: 200,
    inside: <path d="M46 126L110 190M56 106L120 170M80 100L136 156M114 126L50 190M104 106L40 170M80 100L24 156" {...faint} />,
    over: () => <path d="M38 95q8.4 13 16.8 0t16.8 0t16.8 0t16.8 0t16.8 0" {...line} />,
  },
  stein: {
    body: "M36 60H124V186Q124 198 112 198H48Q36 198 36 186Z", top: 66, bottom: 198,
    inside: <path d="M58 92V178M80 92V178M102 92V178" {...faint} strokeWidth={7} opacity={0.18} />,
    over: () => <>{handle("M125 94H130Q150 94 150 114V142Q150 162 130 162H125")}<path d="M26 70C14 62 18 44 34 46C34 28 58 22 70 34C80 18 108 24 108 40C124 34 140 50 134 64C130 74 118 76 112 70C104 80 92 78 88 70C80 82 66 80 62 72C54 82 32 80 26 70Z" {...solid} /></>,
  },
  nata: {
    body: "M13.26 88.12H146.74L126 172Q123 182 112 182H48Q37 182 34 172Z", top: 88, bottom: 182, view: [56, 132],
    inside: <path d="M38 100L52 182M59 104L66 182M80 106V182M101 104L94 182M122 100L108 182" {...faint} />,
    over: () => <><ellipse cx="80" cy="86" rx="67" ry="24" {...solid} /><g fill={C.text} opacity="0.35"><ellipse cx="60" cy="82" rx="12" ry="5" /><ellipse cx="98" cy="90" rx="14" ry="5" /><ellipse cx="92" cy="76" rx="7" ry="3" /></g></>,
  },
  "tea-glass": {
    body: "M44 30C42 64 62 80 58 108C54 136 42 146 50 172Q54 184 66 184H94Q106 184 110 172C118 146 106 136 102 108C98 80 118 64 116 30Z", top: 38, bottom: 184,
    over: () => <path d="M20 190H140Q134 202 116 202H44Q26 202 20 190Z" {...solid} />,
  },
  matryoshka: {
    body: "M80 10C106 10 120 30 120 54C120 66 116 74 112 80C134 92 144 116 144 142C144 176 126 198 104 198H56C34 198 16 176 16 142C16 116 26 92 48 80C44 74 40 66 40 54C40 30 54 10 80 10Z", top: 10, bottom: 198,
    inside: <path d="M14 178Q80 192 146 178" {...faint} />,
    over: () => (
      <>
        <circle cx="80" cy="54" r="25" {...solid} />
        <path d="M57 46Q72 46 80 31Q88 46 103 46" {...line} strokeWidth={3} />
        {dot(71, 55, 2.8)}{dot(89, 55, 2.8)}
        <path d="M74 65Q80 70 86 65" {...line} strokeWidth={2.5} />
        <path d="M48 80Q80 102 112 80" {...line} />
        <g {...line} strokeWidth={3} fill={C.surface}>{[0, 72, 144, 216, 288].map((a) => <ellipse key={a} cx="80" cy="130" rx="8" ry="12" transform={`rotate(${a} 80 143)`} />)}<circle cx="80" cy="143" r="6" /></g>
      </>
    ),
  },
};

const viewOf = (id: string) => DRAWINGS[vesselInfo(id).id].view ?? [0, 208];
/** How tall one is drawn, for each unit of its width. */
export const tallness = (id: string) => viewOf(id)[1] / 160;

/** Where filling starts. The outline covers what is below, which would hide the first minutes of a day. */
export const floorOf = ({ bottom }: { bottom: number }) => bottom - line.strokeWidth / 2;

/** A wave reaches this far down. */
const DIP = 6;
/** Waves on top of something deep enough to still cover `DIP` once the styles have pressed them flat, to a hundredth. Deeper ones cost a browser a lot of memory. */
const RIPPLE = `M-80 0${"q20 -11 40 0t40 0".repeat(4)}V${DIP * 110}H-80Z`;

/**
 * Today as something being filled. Each kind of immersion is a layer, and the
 * top is the daily goal, so "is it full yet" is the whole question.
 *
 * `lively` pours the layers in and lets the surface settle. A new number does it again.
 * `still` only pours, for where there are many of them.
 */
export function Vessel({ id, today, goalSeconds, label, lively, still }: { id: string; today: Totals; goalSeconds: number; label?: string; lively?: number; still?: boolean }) {
  const clip = useId();
  const drawing = DRAWINGS[vesselInfo(id).id];
  const total = CATEGORIES.reduce((sum, c) => sum + today[c], 0);
  // With no goal set, an hour fills it, so there is still something to see.
  const share = Math.min(1, total / (goalSeconds || 3600));
  const [viewTop, viewHeight] = viewOf(id);
  let y = floorOf(drawing);
  const layers = CATEGORIES.filter((c) => today[c] > 0).map((c) => {
    const h = (today[c] / total) * share * (floorOf(drawing) - drawing.top);
    y -= h;
    // A thin one gives up less of itself for the line under it, or a small start would be nothing but lines.
    return { category: c, y, h: h - Math.min(2, h / 4) };
  });
  // A little of it moves a little. Otherwise it would leap higher than it is deep.
  const depth = floorOf(drawing) - y, calm = Math.min(1, depth / 16);
  const ripples = lively && !still;
  const surface = (key: string, at: number, color: string) => (
    <g key={key} style={{ translate: `0 ${at}px`, transition: "translate .5s" }}><rect width="160" y={ripples ? DIP : 0} height="208" fill={color} />{ripples && <path className="ripple" d={RIPPLE} fill={color} />}</g>
  );
  return (
    <svg viewBox={`0 ${viewTop} 160 ${viewHeight}`} role="img" aria-label={label ?? `Today: ${duration(total)}${goalSeconds ? ` of a ${duration(goalSeconds)} goal` : ""}.`} style={{ width: "100%", maxWidth: 168, display: "block" }}>
      <clipPath id={clip}><path d={drawing.body} /></clipPath>
      <g clipPath={`url(#${clip})`}>
        <rect width="160" height="208" fill={C.sunken} />
        <g className={lively ? "pour" : undefined} style={lively ? ({ "--drop": `${drawing.bottom - y}px`, "--leap": `${-7 * calm}px`, "--tilt": `${4.5 * calm}deg`, "--swell": calm } as React.CSSProperties) : undefined}>
          <g key={lively} className={ripples ? "slosh" : undefined} style={ripples ? { transformOrigin: `80px ${y}px` } : undefined}>
            {/* From the top down, each over the one before and on past the bottom, so their edges ripple together and no movement ever shows a gap. */}
            {layers.toReversed().flatMap((l, i) => [surface(l.category, l.y, CATEGORY_COLOR[l.category]), i < layers.length - 1 && surface(`under ${l.category}`, l.y + l.h, C.sunken)])}
          </g>
        </g>
        {drawing.inside}
      </g>
      <path d={drawing.body} {...line} />
      {drawing.over?.(share >= 1)}
    </svg>
  );
}

const WAVES = "q20 -10 40 0t40 0".repeat(6);
/** Twice as wide as the drawing, so it can slide by one full wave and start over unseen. */
const wave = (y: number, color: string) => <path key={color} d={`M-160 ${y}${WAVES}V460H-160Z`} fill={color} />;

/** A drawing with what fills it in a group of its own, for styles to move. `clip` is an id that nothing else on the page has. */
export function Pour({ id, clip, size }: { id: string; clip: string; size: number }) {
  const { body, top, bottom, inside, over } = DRAWINGS[vesselInfo(id).id], [viewTop, viewHeight] = viewOf(id);
  const height = bottom - top;
  return (
    <svg viewBox={`0 ${viewTop} 160 ${viewHeight}`} width={size} height={(size * viewHeight) / 160} aria-hidden className="filling-drawing" style={{ "--empty": `${height + 14}px` } as React.CSSProperties}>
      <clipPath id={clip}><path d={body} /></clipPath>
      <g clipPath={`url(#${clip})`}>
        <rect width="160" height="208" fill={C.sunken} />
        <g className="filling-liquid"><g className="filling-waves">
          {wave(top - 2, "var(--stat-3)")}{wave(top + height * 0.3, "var(--stat-2)")}{wave(top + height * 0.62, "var(--stat-1)")}
        </g></g>
        {inside}
      </g>
      <path d={body} {...line} />
      {over?.(false)}
    </svg>
  );
}

const SAMPLE: Totals = { watching: 26, listening: 14, reading: 0, study: 10, speaking: 0 };

/** `row` keeps it to one line that scrolls sideways, where space matters more than seeing them all. */
export function VesselPicker({ languages, value, onChange, row }: { languages: string[]; value: string; onChange: (id: VesselId) => void; row?: boolean }) {
  const name = useId();
  // Starts with the chosen one in view, which may be far along the row.
  const start = useCallback((list: HTMLDivElement | null) => {
    const chosen = list?.querySelector<HTMLElement>(".vessel:has(:checked)");
    if (list && chosen) list.scrollLeft = chosen.offsetLeft - list.offsetLeft - (list.clientWidth - chosen.offsetWidth) / 2;
  }, []);
  return (
    <div role="radiogroup" aria-label="What to fill" ref={row ? start : undefined} className={row ? "vessels row scroll-x" : "vessels"}>
      {vesselsFor(languages).map((v) => (
        <label key={v.id} className="vessel">
          <input type="radio" name={name} className="sr-only" value={v.id} checked={value === v.id} onChange={() => onChange(v.id)} />
          <span aria-hidden style={{ width: "100%", maxWidth: 72 }}><Vessel id={v.id} today={SAMPLE} goalSeconds={80} /></span>
          <span>{v.label}</span>
        </label>
      ))}
    </div>
  );
}
