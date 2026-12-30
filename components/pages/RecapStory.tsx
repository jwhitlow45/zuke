"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { CATEGORIES, CATEGORY_LABELS } from "@/lib/categories";
import { dayLabel, duration, kindTimes, plural, together } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { milestoneName } from "@/lib/milestones";
import { daysOf, isYear, periodName, shortName } from "@/lib/periods";
import type { Filled, Recap } from "@/lib/recap";
import { C, CATEGORY_COLOR } from "@/lib/theme";
import { addDays } from "@/lib/time";
import { vesselInfo } from "@/lib/vessels";
import { Badge } from "../Badge";
import { calm } from "../calm";
import { KindIcon } from "../KindIcon";
import { Burst, useVessel } from "../Lively";
import { Story, type Slide } from "../Story";
import { tallness, Vessel } from "../Vessel";

/** The month page again, told one thing at a time by what the person fills. Whatever a month has nothing to say about is left out. */

const totalOf = (f: Omit<Filled, "key" | "goalSeconds">) => CATEGORIES.reduce((sum, c) => sum + f[c], 0);
const later = (i: number, step = 90, after = 0) => ({ animationDelay: `${after + i * step}ms` });

/** What the person fills has rolled in and stands by then, and everything on that slide begins. */
const STANDS_MS = 700;

/** Counts up to a time. Whoever wants no movement sees it at once. */
function Rising({ seconds }: { seconds: number }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (calm()) return setShown(seconds);
    const began = performance.now() + STANDS_MS;
    let frame = requestAnimationFrame(function step(now) {
      const done = Math.max(0, Math.min(1, (now - began) / 1100));
      setShown(seconds * (1 - (1 - done) ** 3));
      if (done < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [seconds]);
  // Read out once, not at every step.
  return <><span aria-hidden>{duration(shown)}</span><span className="sr-only">{duration(seconds)}</span></>;
}

type Look = { of: Omit<Filled, "key" | "goalSeconds">; goalSeconds: number };
/** What the person fills, as somebody who takes part. `does` names what it is up to. */
function Mascot({ size, of, goalSeconds, does, style, children }: Look & { size: number; style?: CSSProperties; does: "lands" | "fills" | "cheers" | "climbs" | "sleeps" | "watches" | "eats" | "dances"; children?: ReactNode }) {
  const vessel = useVessel();
  return (
    <span aria-hidden className="story-mascot" data-does={does} style={{ width: `calc(var(--u) * ${size})`, "--high": `calc(var(--u) * ${size * tallness(vessel)})`, ...style } as CSSProperties}>
      {children}
      <span className="story-body"><Vessel id={vessel} today={of} goalSeconds={goalSeconds} label="" lively={1} /></span>
      {(does === "cheers" || does === "climbs") && <Burst />}
    </span>
  );
}

const TINTS = ["var(--stat-1)", "var(--stat-2)", "var(--stat-3)", "var(--stat-4)", "var(--stat-5)"];
/** Spread out without a pattern to see, and the same each time. */
const scattered = (i: number, of: number) => ((i * 0.618034) % 1) * of;
/** Paper of every color coming down over the whole page, with a few of what the person fills among it. */
function Rain({ look }: { look: Look }) {
  const id = useVessel();
  return (
    <span aria-hidden className="story-rain">
      {Array.from({ length: 40 }, (_, i) => (
        <i key={i} data-shape={i % 5 === 0 ? "vessel" : i % 3 === 0 ? "dot" : undefined} style={{ left: `${2 + scattered(i, 92)}%`, background: i % 5 ? TINTS[i % 5] : undefined, "--spin": `${(i % 2 ? 1 : -1) * (180 + (i % 4) * 90)}deg`, "--drift": `${(i % 7) * 8 - 24}px`, animationDuration: `${2600 + (i % 5) * 380}ms`, animationDelay: `${450 + scattered(i * 7, 2600)}ms` } as CSSProperties}>
          {i % 5 === 0 && <Vessel id={id} today={look.of} goalSeconds={look.goalSeconds} label="" />}
        </i>
      ))}
    </span>
  );
}

const Big = ({ children }: { children: ReactNode }) => <p className="story-big">{children}</p>;
const Small = ({ children }: { children: ReactNode }) => <p className="story-small">{children}</p>;

/** Where the sun or the moon stands at an hour. Each is up for twelve of them, from left to right. */
function Sky({ hour, children }: { hour: number; children: ReactNode }) {
  const night = isNight(hour), turn = ((((hour + 0.5 - (night ? 18 : 6)) % 24) + 24) % 24) * 15;
  return (
    <div className="story-sky" aria-hidden style={{ "--lean": `${((turn - 90) / 90) * 9}deg` } as CSSProperties}>
      <svg viewBox="0 0 240 132">
        {night && <path className="story-shooting" d="M0 0L-26 -9" transform="translate(196 24)" stroke={C.text} strokeWidth={2.5} strokeLinecap="round" />}
        {night && [[40, 34, 5], [84, 14, 3.5], [150, 24, 4], [204, 44, 5], [118, 46, 3]].map(([x, y, r], i) => <circle key={i} className="twinkle" cx={x} cy={y} r={r! / 2} fill={C.text} style={later(i, 260)} />)}
        <g className="story-sun" style={{ "--turn": `${turn}deg` } as CSSProperties}>
          {/* Turned back by as much, so the moon does not end up on its head. */}
          <g transform={`translate(22 126) rotate(${-turn})`} fill="var(--takuan)" stroke={C.text} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round">
            {night ? <path d="M7 -15A16 16 0 1 0 15 7A13 13 0 0 1 7 -15Z" /> : <><circle r={12} />{Array.from({ length: 8 }, (_, i) => <path key={i} d="M0 -17V-21" transform={`rotate(${i * 45})`} />)}</>}
          </g>
        </g>
      </svg>
      {children}
    </div>
  );
}
const isNight = (hour: number) => hour < 6 || hour >= 18;

export function RecapStory({ data, language, onClose }: { data: Recap; /** The only one it is about. */ language: string | null; onClose: () => void }) {
  const { one, many, id } = vesselInfo(useVessel());
  const { period, before, best, binge, hour } = data;
  const year = isYear(period), name = shortName(period), end = daysOf(period)[1], running = data.to < end;
  const kinds = CATEGORIES.filter((c) => data.kinds[c] > 0), times = kindTimes(data.kinds), most = Math.max(...kinds.map((c) => data.kinds[c]));
  const more = before && data.seconds > before.seconds ? Math.round(((data.seconds - before.seconds) / before.seconds) * 100) : 0;
  const top = data.titles.slice(0, 3), earned = data.reached.filter((m) => m.day >= data.from).slice(-6);
  const bestDay = data.filled.find((f) => f.key === best.day);
  const asleep = hour !== null && (hour < 5 || hour >= 23);
  const on = (day: string) => together(dayLabel(day, { month: "long", day: "numeric" }));
  /** Filled to a share of itself, in the colors of the whole month. */
  const whole = (share: number) => ({ of: data.kinds, goalSeconds: data.seconds / share });

  const barLater = (i: number) => later(i, 130, STANDS_MS);

  const slides: (Slide | false)[] = [
    {
      key: "start", color: "var(--stat-1)", show: <>
        <Mascot size={46} {...whole(0.86)} does="lands">
          {/* What went into it, thrown up as it lands. */}
          {kinds.map((c, i) => <span key={c} className="story-thrown" style={{ "--at": `${(i - (kinds.length - 1) / 2) * 34}deg`, "--i": i } as CSSProperties}><span><KindIcon kind={c} size={40} /></span></span>)}
        </Mascot>
        <div><Big>{name}</Big><Small>{running ? "So far" : year ? "The whole year" : period.slice(0, 4)}</Small></div>
        <p className="story-hint">Tap to start</p>
      </>,
    },
    {
      key: "time", color: "var(--stat-4)", show: <>
        <Mascot size={26} {...whole(1)} does="fills" style={{ "--stands": `${STANDS_MS}ms` } as CSSProperties} />
        <div><Big><Rising seconds={data.seconds} /></Big><Small>of {language ? languageName(language) : "immersion"}</Small></div>
        <ul className="story-kinds">
          {kinds.map((c, i) => (
            <li key={c} className="arrive" style={{ ...barLater(i), animationFillMode: "backwards" }}>
              <span className="story-kind" style={barLater(i)}><KindIcon kind={c} size={26} /></span><span className="sr-only">{CATEGORY_LABELS[c]}</span>
              <span className="story-bar"><span className="grow-across" style={{ width: `${Math.max(4, (data.kinds[c] / most) * 100)}%`, background: CATEGORY_COLOR[c], ...barLater(i) }} /></span>
              <span>{times[c]}</span>
            </li>
          ))}
        </ul>
        {more > 0 && before && <Small>{more}% more than {before.until && "at this point "}in{"\u00a0"}{shortName(before.period)}</Small>}
      </>,
    },
    data.active > 1 && {
      key: "days", color: "var(--stat-2)", show: <>
        <div><Big>{data.active}</Big><Small>active days{data.full > 0 && <>, {plural(data.full, one, many)}</>}</Small></div>
        <div className="story-shelf" data-months={year || undefined} aria-hidden>
          {data.filled.map((f, i) => (
            <span key={f.key} className={totalOf(f) ? "story-falls" : "story-nothing"} style={{ gridColumnStart: i === 0 && !year ? new Date(f.key).getUTCDay() + 1 : undefined, "--i": i } as CSSProperties}>
              {totalOf(f) > 0 && <Vessel id={id} today={f} goalSeconds={f.goalSeconds} label="" />}
            </span>
          ))}
        </div>
      </>,
    },
    top.length > 0 && {
      key: "top", color: "var(--stat-3)", show: <>
        <Small>Most time with</Small>
        <ol className="story-podium">
          {top.map((t, i) => (
            <li key={t.name} style={{ order: [1, 0, 2][i], "--late": `${(top.length - i - 1) * 260}ms` } as CSSProperties}>
              <span className="story-step" data-stepped={(i === 1 && "first") || (i === 0 && "last") || undefined} style={{ height: `calc(var(--u) * ${[46, 33, 23][i]})`, background: ["var(--stat-3)", "var(--stat-2)", "var(--stat-5)"][i] }}><b>{i + 1}</b></span>
              {/* Up by way of the second step. */}
              {i === 0 && <Mascot size={22} {...whole(1)} does={top.length > 1 ? "climbs" : "cheers"} />}
              <div className="story-named">
                <p className="clamp-3">{t.name}</p>
                <p style={{ color: C.muted }}>{duration(t.seconds)}</p>
              </div>
            </li>
          ))}
        </ol>
      </>,
    },
    data.active > 1 && {
      key: "best", color: "var(--stat-5)", show: <>
        <Small>Best day</Small>
        {bestDay ? <Mascot size={44} of={bestDay} goalSeconds={bestDay.goalSeconds} does="cheers" /> : <Mascot size={44} {...whole(1)} does="cheers" />}
        <div><Big>{duration(best.seconds)}</Big><Small>{together(dayLabel(best.day, year ? { month: "long", day: "numeric" } : { weekday: "long", month: "long", day: "numeric" }))}</Small></div>
        {binge && <p className="story-note">Biggest binge: {duration(binge.seconds)} of {binge.name}{binge.day !== best.day && <>, {on(binge.day)}</>}</p>}
      </>,
    },
    hour !== null && {
      key: "hour", color: isNight(hour) ? "var(--stat-1)" : "var(--takuan)", show: <>
        <Small>Favorite time</Small>
        <Sky hour={hour}><Mascot size={24} {...whole(0.86)} does={asleep ? "sleeps" : "watches"}>{asleep && ["z", "z", "z"].map((z, i) => <b key={i} className="story-z" style={later(i, 900)}>{z}</b>)}</Mascot></Sky>
        <Big>{hour % 12 || 12}{"\u00a0"}{hour < 12 ? "AM" : "PM"}</Big>
      </>,
    },
    data.streak > 2 && {
      key: "streak", color: "var(--stat-2)", show: <>
        <div className="story-row" aria-hidden>{Array.from({ length: Math.min(data.streak, 28) }, (_, i) => <span key={i} style={{ "--i": i, "--late": `${(6 - (i % 7)) * 110 + Math.floor(i / 7) * 420}ms` } as CSSProperties}><span><Vessel id={id} today={data.kinds} goalSeconds={data.seconds} label="" /></span></span>)}</div>
        <div><Big>{plural(data.streak, "day")}</Big><Small>in a row</Small></div>
      </>,
    },
    data.words > 0 && {
      key: "words", color: "var(--stat-4)", show: <>
        <Mascot size={42} {...whole(0.86)} does="eats">{["語", "言", "葉"].map((sign, i) => <span key={sign} className="story-card" style={{ "--i": i - 1, ...later(i, 900) } as CSSProperties}>{language === "ja" || language === "zh" ? sign : <><i /><i /></>}</span>)}</Mascot>
        <div><Big>{data.words.toLocaleString("en")}</Big><Small>{data.words === 1 ? "word" : "words"} saved{data.cards > 0 && <>, {plural(data.cards, "card")}{"\u00a0"}sent</>}</Small></div>
      </>,
    },
    data.fresh.length > 0 && {
      key: "new", color: "var(--stat-5)", show: <>
        <Small>New in {name}</Small>
        <ul className="story-new">
          {data.fresh.slice(0, 6).map((title, i) => <li key={title} style={{ "--lean": `${[-3, 2, -1.5, 3, -2, 1.5][i]}deg`, "--edge": `var(--stat-${(i % 5) + 1})`, ...later(i, 230) } as CSSProperties}>{title}</li>)}
        </ul>
        {data.fresh.length > 6 && <Small>{data.fresh.length - 6}{"\u00a0"}more</Small>}
      </>,
    },
    earned.length > 0 && {
      key: "badges", color: "var(--takuan)", show: <>
        <Small>{earned.length === 1 ? "New badge" : "New badges"}</Small>
        <ul className="story-badges" data-few={earned.length < 3 || undefined}>
          {earned.map((m, i) => <li key={`${m.kind}${m.count}${m.language}`}><span className="story-coin" style={{ "--i": i } as CSSProperties}><span><Badge kind={m.kind} count={m.count} size={96} /></span></span><span className="story-earned">{milestoneName(m)}</span></li>)}
        </ul>
      </>,
    },
    {
      key: "end", color: "var(--stat-1)", show: <>
        <Rain look={whole(1)} />
        <Mascot size={34} {...whole(1)} does="dances" />
        <h2 className="story-big" data-small>{periodName(period)}</h2>
        <dl className="story-sum">
          {[["Time", duration(data.seconds)], ["Active days", String(data.active)], ["Longest streak", plural(data.streak, "day")], ["Best day", duration(best.seconds)], ...(top[0] ? [["Most time with", top[0].name]] : [])].map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="one-line">{value}</dd></div>)}
        </dl>
        {running && <Small>Complete on {on(addDays(end, 1))}</Small>}
      </>,
    },
  ];
  return <Story label={`${periodName(period)} recap`} slides={slides.filter((s) => s !== false)} onClose={onClose} />;
}
