import { Log, type Recent } from "@/components/pages/Log";
import { Pane } from "@/components/Shell";
import { query } from "@/lib/db";
import { placeOf, type Origin } from "@/lib/places";
import { requireUser } from "@/lib/session";
import { placesUsed } from "@/lib/stats";
import { readParams } from "@/lib/params";

export const metadata = { title: "Log" };

/** Also where the phone's share sheet lands: see the manifest in app/icons. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await readParams(searchParams);
  // Android apps disagree about which field carries the link. YouTube uses text.
  const shared = [params.url, params.text, params.title].find((v) => v && /https?:\/\//i.test(v)) ?? null;
  const user = await requireUser({ returnTo: shared ? `/log?url=${encodeURIComponent(shared)}` : undefined });
  const [recent, places] = await Promise.all([
    query<Omit<Recent, "place"> & Origin>(
      `SELECT title, series, category, language, seconds, subtitle_language, url, source, site FROM (
         SELECT DISTINCT ON (lower(coalesce(series, title))) * FROM entries
         WHERE user_id = $1 AND status = 'logged' AND source IN ('manual', 'timer') ORDER BY lower(coalesce(series, title)), occurred_at DESC
       ) latest ORDER BY occurred_at DESC LIMIT 6`,
      [user.id],
    ),
    placesUsed(user.id),
  ]);
  return (
    <Pane user={user}>
      <Log account={user.id} languages={user.languages.map((l) => l.language)} places={places} timezone={user.timezone} recent={recent.map((r) => ({ ...r, place: placeOf(r).site }))} shared={shared} />
    </Pane>
  );
}
