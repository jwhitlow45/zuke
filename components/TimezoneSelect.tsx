/** The city comes first in each label, because that is the part people look for and narrow phones cut off the rest. */
export const zoneLabel = (zone: string) => {
  const parts = zone.replaceAll("_", " ").split("/");
  return parts.length === 1 ? zone : `${parts.at(-1)}, ${parts.slice(0, -1).join(", ")}`;
};

/** `zones` comes from the server, because browsers and Node disagree about the list. */
export function TimezoneSelect({ zones, value, onChange, className = "field" }: { zones: string[]; value: string; onChange: (zone: string) => void; className?: string }) {
  const options = [...new Set([value, "UTC", ...zones])].map((zone) => ({ zone, label: zoneLabel(zone) })).sort((a, b) => (a.label < b.label ? -1 : 1));
  return (
    <select className={className} aria-label="Time zone" value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => <option key={o.zone} value={o.zone}>{o.label}</option>)}
    </select>
  );
}
