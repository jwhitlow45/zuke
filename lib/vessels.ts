/**
 * What the dashboard fills up as the day's goal gets closer. Names only, so the
 * server can check a choice without loading the drawings: see components/Vessel.tsx.
 *
 * `languages` decides which ones are offered first. Anyone can pick any of them.
 * `one` and `many` count the days that filled it.
 */
export const VESSELS = [
  { id: "jar", label: "Pickle jar", languages: [], toward: "a full jar", done: "The jar is full", one: "full jar", many: "full jars" },
  { id: "mug", label: "Mug", languages: ["en"], toward: "a full mug", done: "The mug is full", one: "full mug", many: "full mugs" },
  { id: "onigiri", label: "Onigiri", languages: ["ja"], toward: "a full onigiri", done: "One whole onigiri", one: "full onigiri", many: "full onigiri" },
  { id: "ramen", label: "Ramen", languages: ["ja"], toward: "a full bowl", done: "The bowl is full", one: "full bowl", many: "full bowls" },
  { id: "daruma", label: "Daruma", languages: ["ja"], toward: "the second eye", done: "Both eyes painted", one: "finished daruma", many: "finished daruma" },
  { id: "onggi", label: "Kimchi pot", languages: ["ko"], toward: "a full pot", done: "The pot is full", one: "full pot", many: "full pots" },
  { id: "bao", label: "Bao", languages: ["zh", "yue"], toward: "a full bao", done: "One whole bao", one: "full bao", many: "full bao" },
  { id: "bubble-tea", label: "Bubble tea", languages: ["zh", "yue"], toward: "a full cup", done: "The cup is full", one: "full cup", many: "full cups" },
  { id: "phin", label: "Phin coffee", languages: ["vi"], toward: "a full glass", done: "The glass is full", one: "full glass", many: "full glasses" },
  { id: "coconut", label: "Coconut", languages: ["th", "id", "ms", "tl"], toward: "a full coconut", done: "The coconut is full", one: "full coconut", many: "full coconuts" },
  { id: "chai", label: "Kulhad chai", languages: ["hi", "ur", "bn", "pa", "mr", "gu"], toward: "a full cup", done: "The cup is full", one: "full cup", many: "full cups" },
  { id: "taco", label: "Taco", languages: ["es"], toward: "a full taco", done: "One whole taco", one: "full taco", many: "full tacos" },
  { id: "mate", label: "Mate", languages: ["es"], toward: "a full gourd", done: "The gourd is full", one: "full gourd", many: "full gourds" },
  { id: "baguette", label: "Baguette", languages: ["fr"], toward: "a full baguette", done: "One whole baguette", one: "full baguette", many: "full baguettes" },
  { id: "gelato", label: "Gelato", languages: ["it"], toward: "a full gelato", done: "One whole gelato", one: "full gelato", many: "full gelatos" },
  { id: "stein", label: "Stein", languages: ["de"], toward: "a full stein", done: "The stein is full", one: "full stein", many: "full steins" },
  { id: "nata", label: "Pastel de nata", languages: ["pt"], toward: "a full tart", done: "One whole tart", one: "full tart", many: "full tarts" },
  { id: "tea-glass", label: "Tea glass", languages: ["tr", "ar", "fa"], toward: "a full glass", done: "The glass is full", one: "full glass", many: "full glasses" },
  { id: "matryoshka", label: "Matryoshka", languages: ["ru", "uk"], toward: "a full doll", done: "The doll is full", one: "full doll", many: "full dolls" },
] as const satisfies readonly { id: string; label: string; languages: readonly string[]; toward: string; done: string; one: string; many: string }[];

export type VesselId = (typeof VESSELS)[number]["id"];

export const isVessel = (value: unknown): value is VesselId => VESSELS.some((v) => v.id === value);

/** Falls back to the jar, so removing a drawing later cannot break an account that chose it. */
export const vesselInfo = (id: string) => VESSELS.find((v) => v.id === id) ?? VESSELS[0];

/** The pickle jar Zuke is named after, then the ones that go with the user's languages. */
export function vesselsFor(languages: string[]) {
  const [jar, ...others] = VESSELS;
  const mine = others.filter((v) => v.languages.some((l) => languages.includes(l)));
  return [jar, ...mine, ...others.filter((v) => !mine.includes(v))];
}
