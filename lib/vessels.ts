/**
 * What the dashboard fills up as the day's goal gets closer. Names only, so the
 * server can check a choice without loading the drawings: see components/Vessel.tsx.
 *
 * `languages` decides which ones are offered first. Anyone can pick any of them.
 */
export const VESSELS = [
  { id: "jar", label: "Pickle jar", languages: [], toward: "a full jar", done: "The jar is full" },
  { id: "mug", label: "Mug", languages: ["en"], toward: "a full mug", done: "The mug is full" },
  { id: "onigiri", label: "Onigiri", languages: ["ja"], toward: "a whole onigiri", done: "One whole onigiri" },
  { id: "ramen", label: "Ramen", languages: ["ja"], toward: "a full bowl", done: "The bowl is full" },
  { id: "daruma", label: "Daruma", languages: ["ja"], toward: "the second eye", done: "Both eyes painted" },
  { id: "onggi", label: "Kimchi pot", languages: ["ko"], toward: "a full pot", done: "The pot is full" },
  { id: "bao", label: "Bao", languages: ["zh", "yue"], toward: "a whole bao", done: "One whole bao" },
  { id: "bubble-tea", label: "Bubble tea", languages: ["zh", "yue"], toward: "a full cup", done: "The cup is full" },
  { id: "phin", label: "Phin coffee", languages: ["vi"], toward: "a full glass", done: "The glass is full" },
  { id: "coconut", label: "Coconut", languages: ["th", "id", "ms", "tl"], toward: "a full coconut", done: "The coconut is full" },
  { id: "chai", label: "Kulhad chai", languages: ["hi", "ur", "bn", "pa", "mr", "gu"], toward: "a full cup", done: "The cup is full" },
  { id: "taco", label: "Taco", languages: ["es"], toward: "a whole taco", done: "One whole taco" },
  { id: "mate", label: "Mate", languages: ["es"], toward: "a full gourd", done: "The gourd is full" },
  { id: "baguette", label: "Baguette", languages: ["fr"], toward: "a whole baguette", done: "One whole baguette" },
  { id: "gelato", label: "Gelato", languages: ["it"], toward: "a whole gelato", done: "One whole gelato" },
  { id: "stein", label: "Stein", languages: ["de"], toward: "a full stein", done: "The stein is full" },
  { id: "nata", label: "Pastel de nata", languages: ["pt"], toward: "a whole tart", done: "One whole tart" },
  { id: "tea-glass", label: "Tea glass", languages: ["tr", "ar", "fa"], toward: "a full glass", done: "The glass is full" },
  { id: "matryoshka", label: "Matryoshka", languages: ["ru", "uk"], toward: "a full doll", done: "The doll is full" },
] as const satisfies readonly { id: string; label: string; languages: readonly string[]; toward: string; done: string }[];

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
