import { useState } from "react";
import { CATEGORY_LABELS, type Category } from "@/lib/categories";
import { placeNamed, PLACES } from "@/lib/places";

/** Longer than a name may be, so no place is ever called this. */
const ANOTHER = "another".padEnd(61, "-");

/** Where something was watched. The places somebody uses come first, then the ones for this kind of immersion. */
export function PlaceSelect({ value, kind, used, onChange }: { value: string; kind: Category; used: string[]; onChange: (place: string) => void }) {
  const [typing, setTyping] = useState(false);
  if (typing) {
    return <input className="field" autoFocus maxLength={60} placeholder="Name of the place" value={value} onChange={(e) => onChange(e.target.value)} onBlur={() => { if (!value.trim() || placeNamed(value)) setTyping(false); }} />;
  }
  const mine = value && !placeNamed(value) && !used.includes(value) ? [value, ...used] : used;
  const others = PLACES.filter((p) => !mine.includes(p.name));
  const option = (name: string) => <option key={name} value={name}>{name}</option>;
  return (
    <select className="field" value={placeNamed(value)?.name ?? value} onChange={(e) => { if (e.target.value === ANOTHER) { onChange(""); setTyping(true); } else onChange(e.target.value); }}>
      <option value="">Not set</option>
      {mine.length > 0 && <optgroup label="Used before">{mine.map(option)}</optgroup>}
      <optgroup label={CATEGORY_LABELS[kind]}>{others.filter((p) => p.kind === kind).map((p) => option(p.name))}</optgroup>
      <optgroup label="Everything else">
        {others.filter((p) => p.kind !== kind).map((p) => option(p.name))}
        <option value={ANOTHER}>Another place…</option>
      </optgroup>
    </select>
  );
}
