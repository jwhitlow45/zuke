"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { duration } from "@/lib/format";
import type { Saved } from "@/lib/saved";
import { C } from "@/lib/theme";
import { api } from "../api";
import { ICON } from "../Icon";
import { addressOf } from "../items";
import { Count, Shot } from "../Pictures";
import { NameForm } from "../SaveTool";
import { Share, useShares } from "../shares";
import { Action } from "../Tools";
import { Card, Notice } from "../ui";
import { More, Unfold } from "../Unfold";
import { useAction } from "../useAction";

const AT_FIRST = 12;

/** Something somebody keeps. `picture` is what its picture is of. */
type Tile = { item: string; href: string; picture: string | null; title: string; line: string | null; count?: number | null };

/** What somebody keeps to watch: playlists of their own, those from elsewhere and shows, and single videos. */
export function SavedShelf({ saved: { mine, lists, videos } }: { saved: Saved }) {
  const router = useRouter();
  // Those on servers of one's own are asked for ahead. YouTube turns away who asks a lot.
  const shares = useShares(videos.map((v) => v.item), videos.slice(0, AT_FIRST).map((v) => v.item).filter((item) => item.startsWith("media:")));
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (naming) field.current?.focus({ preventScroll: true }); }, [naming]);
  const { busy, error, run } = useAction();
  const all: Tile[] = [
    ...mine.map((p) => ({ item: p.id, href: `/watch?list=${p.id}`, picture: p.first, title: p.name, line: null, count: p.count })),
    ...lists.map((l) => ({ item: l.item, href: addressOf(l.item)!, picture: l.first, title: l.title, line: l.by, count: l.count })),
    ...videos.map((v) => ({ item: v.item, href: addressOf(v.item)!, picture: v.item, title: v.title, line: v.by ?? (v.seconds ? duration(v.seconds) : null) })),
  ];
  const tile = (t: Tile) => (
    <li key={t.item}>
      <Link href={t.href} prefetch={false} className="row-link">
        <span className="picture"><Shot of={t.picture} />{t.count == null ? <Share of={shares.get(t.item)} /> : <Count of={t.count} />}</span>
        <span className="clamp" style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35, marginTop: 6, overflowWrap: "anywhere" }}>{t.title}</span>
        <span className="one-line" style={{ display: "block", fontSize: 13, color: C.muted }}>{t.line}</span>
      </Link>
    </li>
  );
  const create = () => run(async () => {
    if (!name.trim()) return field.current?.focus();
    const { id } = await api<{ id: string }>("playlists", { body: { name } });
    router.push(`/watch?list=${id}`);
  });
  return (
    // With nothing under it, the heading's own room below would put it above the middle of the card.
    <Card title="Saved" style={all.length ? undefined : { paddingBottom: 6 }} aside={<Action icon={ICON.plus} aria-expanded={naming} onClick={() => setNaming(!naming)}>New playlist</Action>}>
      <Unfold open={naming} className="new-playlist">
        <NameForm ref={field} name={name} onName={setName} busy={busy} onSubmit={(e) => { e.preventDefault(); void create(); }} />
        {error && <Notice tone="error">{error}</Notice>}
      </Unfold>
      {all.length > 0 && <ul className="tiles scroll-x row">{all.slice(0, AT_FIRST).map(tile)}</ul>}
      {all.length > AT_FIRST && <More label={`${all.length - AT_FIRST}\u00a0more`} style={{ marginTop: 6 }}><ul className="tiles" style={{ paddingTop: 6 }}>{all.slice(AT_FIRST).map(tile)}</ul></More>}
    </Card>
  );
}
