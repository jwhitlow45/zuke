import type { SelectHTMLAttributes } from "react";
import { LANGUAGE_CODES, languageName } from "@/lib/languages";

const sorted = [...LANGUAGE_CODES].map((code) => ({ code, name: languageName(code) })).sort((a, b) => a.name.localeCompare(b.name));

/** The user's own languages first, then everything else. */
export function LanguageSelect({ mine = [], extra = [], ...props }: { mine?: string[]; extra?: { value: string; label: string }[] } & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className="field" {...props}>
      {extra.map((e) => (
        <option key={e.value} value={e.value}>{e.label}</option>
      ))}
      {mine.length > 0 && (
        <optgroup label="Your languages">
          {mine.map((code) => <option key={code} value={code}>{languageName(code)}</option>)}
        </optgroup>
      )}
      <optgroup label={mine.length ? "All languages" : "Languages"}>
        {sorted.filter((l) => !mine.includes(l.code)).map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
      </optgroup>
    </select>
  );
}
