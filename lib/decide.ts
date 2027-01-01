import { languageName, languageNamedIn, normalizeLanguage, trackLanguage } from "./languages";

/**
 * Decides whether something that was played counts as immersion.
 *
 * Audio tags cannot be taken at face value. Plenty of Japanese shows carry a
 * single audio track tagged "English", so dropping everything not tagged with
 * the target language would silently lose real immersion. The outcomes are:
 *
 *   logged   confident it is a language the user is learning
 *   review   the evidence disagrees, so ask
 *   skipped  confident it is something else
 *
 * Kept free of I/O so every combination can be tested directly.
 */

export type AudioTrack = { language: string | null; title: string | null; selected: boolean };

export type Rule = { action: "assume" | "skip"; language: string | null; scope: "series" | "library"; value: string };

/** Which subtitles to assume when a source does not say. `language` can also be "none". */
export type SubtitleRule = Pick<Rule, "scope" | "value"> & { language: string };

export type Evidence = {
  tracks: AudioTrack[];
  originalLanguage: string | null;
  targets: string[];
  rule: Rule | null;
};

export type Decision = {
  status: "logged" | "review" | "skipped";
  language: string | null;
  tagged: string | null;
  reason: string;
  /** Another language was picked in a file that has one the user learns, or the track says so by name. No wrong tag, then. */
  dub?: boolean;
};

export function decideLanguage({ tracks, originalLanguage, targets, rule }: Evidence): Decision {
  const playing = tracks.find((t) => t.selected) ?? (tracks.length === 1 ? tracks[0]! : null);
  const tagged = normalizeLanguage(playing?.language);
  const named = languageNamedIn(playing?.title);
  const heard = named ?? tagged;
  const hasTrackIn = (language: string) => tracks.some((t) => trackLanguage(t) === language);

  if (rule?.action === "skip") {
    return { status: "skipped", language: heard, tagged, reason: `You chose to skip "${rule.value}".` };
  }

  if (rule?.action === "assume" && rule.language && heard !== rule.language) {
    // Playing an English track in a file that also has a Japanese one is a dub,
    // chosen on purpose. So is a track whose own title names another language.
    const dub = heard !== null && (named !== null || hasTrackIn(rule.language));
    if (!dub) {
      return {
        status: targets.includes(rule.language) ? "logged" : "skipped",
        language: rule.language,
        tagged,
        reason: `You chose ${languageName(rule.language)} for "${rule.value}".`,
      };
    }
  }

  if (heard && targets.includes(heard)) {
    const reason =
      named && tagged && named !== tagged
        ? `The track is named ${languageName(named)}, although it is tagged ${languageName(tagged)}.`
        : `The audio track is ${languageName(heard)}.`;
    return { status: "logged", language: heard, tagged, reason };
  }

  const originalIsTarget = originalLanguage !== null && targets.includes(originalLanguage);

  if (heard) {
    if (originalIsTarget && !named && !hasTrackIn(originalLanguage)) {
      return {
        status: "review",
        language: originalLanguage,
        tagged,
        reason: `Tagged ${languageName(heard)}, but originally ${languageName(originalLanguage)}.`,
      };
    }
    return { status: "skipped", language: heard, tagged, reason: `The audio track is ${languageName(heard)}.`, dub: named !== null || targets.some(hasTrackIn) };
  }

  if (originalLanguage && !originalIsTarget) {
    return {
      status: "skipped",
      language: originalLanguage,
      tagged,
      reason: `The audio has no language tag, and this was made in ${languageName(originalLanguage)}.`,
    };
  }
  return {
    status: "review",
    language: originalLanguage,
    tagged,
    reason: originalLanguage
      ? `The audio has no language tag, but this was made in ${languageName(originalLanguage)}.`
      : "The language is\u00a0unknown.",
  };
}

/** The most specific rule wins: a rule for one show beats a rule for its whole library. */
export function pickRule<R extends Pick<Rule, "scope" | "value">>(rules: R[], series: string | null, library: string | null): R | null {
  const same = (a: string, b: string | null) => b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();
  return (
    rules.find((r) => r.scope === "series" && same(r.value, series)) ??
    rules.find((r) => r.scope === "library" && same(r.value, library)) ??
    null
  );
}

/** The same tracks with another one on. */
export const withSound = <T extends AudioTrack>(tracks: T[], chosen: number): T[] => tracks.map((t, i) => ({ ...t, selected: i === chosen }));
/** The first in a language somebody learns, or -1. */
export const studiedSound = (tracks: AudioTrack[], targets: string[]): number => tracks.findIndex((t) => targets.includes(trackLanguage(t) ?? ""));
