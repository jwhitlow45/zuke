"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CATEGORIES, CATEGORY_LABELS } from "@/lib/categories";
import { dayLabel, duration, minutesBetween, minutesText, plural, together } from "@/lib/format";
import { historyHref, type HistoryFilter } from "@/lib/historyFilter";
import { languageName } from "@/lib/languages";
import { firstOf, milestoneName, pilesOf, type Ahead, type MilestoneKind, type Pile } from "@/lib/milestones";
import { isYear, periodName, recapHref, shortName } from "@/lib/periods";
import type { Filled, Recap as Data } from "@/lib/recap";
import { C } from "@/lib/theme";
import { vesselInfo } from "@/lib/vessels";
import { Badge } from "../Badge";
import { BarList, PlaceList } from "../charts";
import { Segmented } from "../Choice";
import { Icon, ICON } from "../Icon";
import { KindIcon } from "../KindIcon";
import { Quiet, useVessel, wobble } from "../Lively";
import { Card, Change, Chevron, RowMark, Stat } from "../ui";
import { Unfold } from "../Unfold";
import { Vessel } from "../Vessel";

/** The month or year this page is about. Its name opens the list of all of them, and the arrows go one along. */
function PeriodPicker({ data: { period, periods }, language }: { data: Data; language: string | null }) {
  const router = useRouter();
  const alike = periods.filter((p) => isYear(p) === isYear(period));
  const at = alike.indexOf(period);
  const arrow = (to: string | undefined, name: string, icon: string) =>
    to ? <Link href={recapHref(to, language)} replace scroll={false} className="round" aria-label={`${name}: ${periodName(to)}`}><Icon d={icon} size={22} /></Link>
      : <button type="button" className="round" disabled aria-label={name}><Icon d={icon} size={22} /></button>;
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "-4px 0 6px" }}>
      <h2 className="pick period">
        <span>{periodName(period)}</span>
        <Icon d={ICON.pick} size={18} />
        <select aria-label="Month or year" value={period} onChange={(e) => router.replace(recapHref(e.target.value, language), { scroll: false })}>
          {periods.filter(isYear).reverse().map((year) => (
            <optgroup key={year} label={year}>
              {/* With one month in it, the year has nothing of its own to say. */}
              {periods.filter((p) => p.startsWith(`${year}-`)).length > 1 && <option value={year}>All of {year}</option>}
              {periods.filter((p) => p.startsWith(`${year}-`)).reverse().map((month) => <option key={month} value={month}>{shortName(month)}</option>)}
            </optgroup>
          ))}
        </select>
      </h2>
      <span style={{ display: "flex", marginRight: -9 }}>{arrow(alike[at - 1], "Earlier", ICON.back)}{arrow(alike[at + 1], "Later", ICON.forward)}</span>
    </div>
  );
}

const totalOf = (f: Filled) => CATEGORIES.reduce((sum, c) => sum + f[c], 0);

/**
 * Every day of the month as what it filled, or every month of the year. As in
 * the graphs on Today, a tap or a resting mouse says which one it is, and a
 * second tap or a click goes there.
 */
function Shelf({ data, language }: { data: Data; language: string | null }) {
  const router = useRouter();
  const { one, many, id } = vesselInfo(useVessel());
  const [picked, setPicked] = useState<{ key: string; poked: boolean } | null>(null);
  const press = useRef<{ type: string; was: boolean } | null>(null);
  const shelf = useRef<HTMLDivElement>(null);
  const months = isYear(data.period);
  const isPicked = picked !== null;
  useEffect(() => {
    if (!isPicked) return;
    const away = (e: Event) => { if (!shelf.current?.contains(e.target as Node)) setPicked(null); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") setPicked(null); };
    document.addEventListener("click", away);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("click", away); document.removeEventListener("keydown", escape); };
  }, [isPicked]);

  const nameOf = (key: string) => (months ? `in\u00a0${shortName(key)}` : `on\u00a0${dayLabel(key, { weekday: "short", month: "short", day: "numeric" })}`);
  const hrefOf = (key: string) => (months ? recapHref(key, language) : historyHref({ ...(language && { language }), from: key, to: key }));
  const shown = picked && data.filled.find((f) => f.key === picked.key);
  const time = shown ? totalOf(shown) : 0;
  return (
    <div>
      <p role="status" className="one-line" style={{ minHeight: 24, fontSize: 15, color: C.muted }}>
        {!shown ? [data.full > 0 && plural(data.full, one, many), plural(data.active, "active day")].filter(Boolean).join(" · ")
          : time > 0 ? <Link href={hrefOf(shown.key)} className="row-link readout"><strong style={{ color: C.text }}>{duration(time)}</strong> {nameOf(shown.key)}<Chevron /></Link>
          : `Nothing ${nameOf(shown.key)}`}
      </p>
      <div ref={shelf} className="shelf" data-months={months || undefined} onPointerLeave={(e) => { if (e.pointerType === "mouse") setPicked(null); }}>
        {data.filled.map((f, i) => (
          <button
            key={f.key} type="button" data-empty={!totalOf(f) || undefined} aria-label={`${months ? periodName(f.key) : dayLabel(f.key, { weekday: "short", month: "short", day: "numeric" })}: ${totalOf(f) ? duration(totalOf(f)) : "nothing"}`}
            // Weeks run from Sunday to Saturday, as in the year on Today.
            style={{ "--i": i, gridColumnStart: i === 0 && !months ? new Date(f.key).getUTCDay() + 1 : undefined } as React.CSSProperties}
            onPointerEnter={(e) => { if (e.pointerType === "mouse") setPicked({ key: f.key, poked: false }); }}
            onPointerDown={(e) => { press.current = { type: e.pointerType, was: picked?.key === f.key }; }}
            onFocus={() => { if (!press.current) setPicked({ key: f.key, poked: false }); }}
            onClick={() => {
              const p = press.current;
              press.current = null;
              // A key press has no pointer, and has read out the day already.
              if (totalOf(f) && (!p || p.type === "mouse" || p.was)) router.push(hrefOf(f.key));
              else setPicked({ key: f.key, poked: true });
            }}
          >
            <span aria-hidden className={picked?.key === f.key && picked.poked ? "wobble" : undefined}><Vessel id={id} today={f} goalSeconds={f.goalSeconds} label="" lively={1} /></span>
            {months && <span aria-hidden>{dayLabel(`${f.key}-01`, { month: "short" })}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => <section><h3 style={{ fontSize: 17, marginBottom: 8 }}>{title}</h3>{children}</section>;

const leftOf = ({ kind, left }: Ahead) => `${kind === "hours" ? duration(left * 3600) : kind === "days" ? plural(left, "day") : left.toLocaleString("en")} to\u00a0go`;

const PILES: Record<MilestoneKind, string> = { days: "Streak", hours: "Time", words: "Words" };
/** How many lie under the newest badge and still show. */
const UNDER = 2;

/** Every badge of a kind in the order it was earned, and then the next one, filled as far as it has come. */
function History({ pile: { kind, badges, next }, thisYear }: { pile: Pile; thisYear: string }) {
  const languages = new Set([...badges, ...(next ? [next] : [])].map((m) => m.language)).size > 1;
  const item = (key: string, i: number, badge: ReactNode, name: string, under: string, language?: string) => (
    <li key={key} style={{ "--i": i } as React.CSSProperties}>
      <span className="hop">{badge}</span>
      <span className="sr-only">{name}, </span>
      {languages && language && <span style={{ color: C.text }}>{languageName(language)}</span>}
      <span>{under}</span>
    </li>
  );
  return (
    <ol className="badge-history">
      {[...badges].sort((a, b) => a.day.localeCompare(b.day)).map((m, i) => item(`${m.language}${m.count}`, i, <Badge kind={kind} count={m.count} size={60} />, milestoneName(m), dayLabel(m.day, { month: "short", day: "numeric", ...(m.day.startsWith(thisYear) ? {} : { year: "numeric" }) }), m.language))}
      {next && item("next", badges.length, <Badge kind={kind} count={next.count} size={60} share={next.share} />, milestoneName(next), leftOf(next), next.language)}
    </ol>
  );
}

/** What was reached, as badges that pile up. A tap on a pile lays all of its badges out. */
function Milestones({ data }: { data: Data }) {
  const [open, setOpen] = useState<MilestoneKind | null>(null);
  const piles = pilesOf(data.reached, data.ahead);
  return (
    <Part title="Milestones">
      <div className="piles">
        {piles.map(({ kind, badges, next }) => {
          const top = badges.at(-1);
          return (
            <button key={kind} type="button" className="pile" aria-expanded={open === kind} disabled={!top && !next} onClick={(e) => { if (open !== kind) wobble(e.currentTarget.firstElementChild!); setOpen(open === kind ? null : kind); }}>
              <span className="pile-badges">
                {badges.slice(0, -1).slice(-UNDER).reverse().map((m, i) => <span key={`${m.language}${m.count}`} className="under" data-side={i ? "right" : "left"}><Badge kind={kind} count={m.count} size={58} /></span>)}
                <span className="hop">{top ? <Badge kind={kind} count={top.count} size={80} /> : <Badge kind={kind} count={next?.count ?? firstOf(kind)} size={80} share={next?.share ?? 0} />}</span>
              </span>
              {top && <span className="sr-only">{milestoneName(top)}, </span>}
              <strong>{PILES[kind]}{(top || next) && <RowMark d={ICON.more} />}</strong>
              <span>{next ? leftOf(next) : top ? dayLabel(top.day) : "None yet"}</span>
            </button>
          );
        })}
      </div>
      {piles.map((pile) => <Unfold key={pile.kind} open={open === pile.kind}><History pile={pile} thisYear={data.to.slice(0, 4)} /></Unfold>)}
    </Part>
  );
}

const SHOWN = 8;
/** "9 PM" */
const hourName = (hour: number) => `${hour % 12 || 12}\u00a0${hour < 12 ? "AM" : "PM"}`;

export function Recap({ data, languages, language }: { data: Data | null; languages: string[]; language: string | null }) {
  const router = useRouter();
  const choice = languages.length > 1 && (
    <Segmented
      fill label="Language" value={language} onChange={(l) => router.replace(recapHref(data?.period ?? null, l), { scroll: false })} style={{ marginBottom: 10 }}
      options={[{ value: null, label: "All languages" }, ...languages.map((l) => ({ value: l, label: languageName(l) }))]}
    />
  );
  if (!data) return <>{choice}<Card><Quiet>Nothing logged yet.</Quiet></Card></>;
  const { period, before, binge, best } = data;
  const mine: HistoryFilter = { ...(language && { language }), from: data.from, to: data.to };
  const more = before && data.seconds > before.seconds ? Math.round(((data.seconds - before.seconds) / before.seconds) * 100) : 0;
  const kinds = CATEGORIES.filter((c) => data.kinds[c] > 0);
  const on = (day: string) => dayLabel(day, isYear(period) ? { month: "short", day: "numeric" } : { weekday: "short", month: "short", day: "numeric" });
  return (
    <>
      {choice}
      <PeriodPicker data={data} language={language} />
      <Card key={`${period} ${language}`}>
        <div className="recap">
          <div>
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
                <p style={{ fontSize: 48, fontWeight: 700, letterSpacing: "-0.04em", lineHeight: 1.05, whiteSpace: "nowrap" }}>
                  <Link href={historyHref(mine)} className="row-link" style={{ display: "inline" }}>{duration(data.seconds)}</Link>
                  {/* Only when there was more. A slower month is told by its number alone. */}
                  {more > 0 && <Change percent={more} />}
                </p>
                {before && <p style={{ fontSize: 14, color: C.muted, textAlign: "right" }}>{duration(before.seconds)} {before.until ? `by\u00a0${dayLabel(before.until)}` : `in\u00a0${shortName(before.period)}`}</p>}
              </div>
              <Shelf data={data} language={language} />
              <ul style={{ display: "flex", flexWrap: "wrap", columnGap: 18, marginTop: 6, fontSize: 15 }}>
                {kinds.map((c, i) => (
                  <li key={c}>
                    <Link href={historyHref({ ...mine, kind: c })} className="row-link tap-row" title={CATEGORY_LABELS[c]} style={{ display: "flex", alignItems: "center", gap: 7, padding: "6px 0" }}>
                      <KindIcon kind={c} />
                      <span className="sr-only">{CATEGORY_LABELS[c]}</span>
                      <span style={{ fontVariantNumeric: "tabular-nums" }}>{minutesText(minutesBetween(kinds.slice(0, i).reduce((s, k) => s + data.kinds[k], 0), data.kinds[c]), true)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            <dl className="figures">
              <Stat label="Longest streak" value={plural(data.streak, "day")} />
              <Stat label="Best day" value={duration(best.seconds)} note={on(best.day)} href={historyHref({ ...mine, from: best.day, to: best.day })} />
              {binge && <Stat label="Biggest binge" value={duration(binge.seconds)} note={binge.name} href={historyHref({ ...mine, from: binge.day, to: binge.day, title: binge.name })} />}
              {data.hour !== null && <Stat label="Favorite time" value={hourName(data.hour)} />}
              {data.words > 0 && <Stat label="Words saved" value={data.words.toLocaleString("en")} note={data.cards > 0 ? `${plural(data.cards, "card")} sent` : undefined} />}
            </dl>
          </div>
          <div>
            {data.reached.length + data.ahead.length > 0 && <Milestones data={data} />}
            <Part title="Most time with"><BarList items={data.titles.map((t) => ({ ...t, href: historyHref({ ...mine, title: t.name }) }))} /></Part>
            <Part title="Where it came from"><PlaceList places={data.places} hrefFor={(place, way) => historyHref({ ...mine, place, way })} /></Part>
            {data.fresh.length > 0 && (
              <Part title={together(`New in ${shortName(period)}`)}>
                <div className="dots" style={{ fontSize: 15 }}>
                  <ul>
                    {data.fresh.slice(0, SHOWN).map((name) => <li key={name}><Link href={historyHref({ ...mine, title: name })} className="row-link">{name}</Link></li>)}
                    {data.fresh.length > SHOWN && <li style={{ color: C.muted }}>{data.fresh.length - SHOWN}{"\u00a0"}more</li>}
                  </ul>
                </div>
              </Part>
            )}
          </div>
        </div>
      </Card>
    </>
  );
}
