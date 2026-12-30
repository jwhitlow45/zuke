"use client";

import Form from "next/form";
import type { CSSProperties, ReactNode } from "react";
import { Icon, ICON } from "./Icon";

/**
 * A search that stays in the address of its page, so it is still there after
 * going back. `kept` is what else the address says. What is inside follows the field on its line.
 */
export function SearchField({ action, hint, value, kept, style, children }: { action: string; hint: string; value: string | undefined; kept: [name: string, value: string][]; style?: CSSProperties; children?: ReactNode }) {
  return (
    // Without loading the site again, which would stop a video playing in the corner.
    <Form action={action} onSubmit={() => { if (matchMedia("(pointer: coarse)").matches) (document.activeElement as HTMLElement | null)?.blur(); }} style={{ display: "flex", gap: 8, ...style }}>
      {/* The button sits inside the field, so what follows fits beside it on a narrow phone without cutting off the hint. */}
      <div className="search-field">
        <input key={value ?? ""} className="field" type="search" name="q" defaultValue={value} placeholder={hint} aria-label={hint} />
        <button className="round" aria-label="Search">
          <Icon d={ICON.search} size={20} />
        </button>
      </div>
      {kept.map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      {children}
    </Form>
  );
}
