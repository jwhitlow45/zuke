"use client";

import { aboutOneForm, IRREGULAR, type Conjugation } from "@/lib/conjugationForms";
import type { Cell, Table } from "@/lib/conjugationTable";
import { Icon } from "./Icon";

const GRID = "M4 5.5h16v13H4zM4 9.8h16M4 14.2h16M10 5.5v13";

export function TableButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return <button type="button" className="round forms-button" aria-label="Conjugation table" title="Conjugation table" aria-expanded={open} onClick={onToggle}><Icon d={GRID} size={21} weight={1.9} /></button>;
}

/** 来 is written the same in every form, so how it is read stands above it. */
function Kanji({ text, kuru }: { text: string; kuru: Cell["kuru"] }) {
  const at = kuru ? text.lastIndexOf("来") : -1;
  return at < 0 ? text : <>{text.slice(0, at)}<ruby>来<rt>{kuru}</rt></ruby>{text.slice(at + 1)}</>;
}

/** Every everyday form of a word. The one it has in the text is marked, or the one that was built on. */
export function ConjugationTable({ tables, how, language }: { tables: Table[]; how: Conjugation | null | undefined; language: string }) {
  // する on a noun is a step of its own there, and part of the word here.
  const said = how?.steps.map((s) => s.form).filter((f) => f !== "suru-verb").join(" ") ?? "";
  // 食べさせられなかった goes further than the table does, on from 食べさせられない.
  const paths = tables.flatMap((t) => t.rows.flatMap((r) => [...r.plain, ...r.negative].map((c) => c.path)));
  const nearest = paths.reduce((best, p) => (p.length > best.length && `${said} `.startsWith(`${p} `) ? p : best), "");
  const side = (cells: Cell[]) => (
    <td>
      {cells.map((c) => (
        <span key={c.text} data-said={nearest && c.path === nearest ? (nearest === said ? "exactly" : "so far") : undefined}>
          <Kanji text={c.text.slice(0, c.from)} kuru={c.kuru} /><wbr /><em>{c.text.slice(c.from)}</em>{c.note && aboutOneForm(c.note) && <><i aria-hidden /><span className="sr-only"> irregular</span></>}
        </span>
      ))}
    </td>
  );
  return tables.map((t) => (
    <div key={t.kind} className="forms">
      <table lang={language}>
        <thead><tr lang="en"><td /><td /><th scope="col">negative</th></tr></thead>
        <tbody>
          {t.rows.map((r) => <tr key={r.name}><th scope="row" lang="en">{r.name}</th>{side(r.plain)}{side(r.negative)}</tr>)}
        </tbody>
      </table>
      {t.notes.map((n) => <p key={n}>{aboutOneForm(n) && <i aria-hidden />}{IRREGULAR[n]}</p>)}
    </div>
  ));
}
