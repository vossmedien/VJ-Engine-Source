import type { AiSongContext } from "./aiSongContext";

const DEFAULT_PRESETS: EventModePresetId[] = ["open", "party", "ambient"];

export function autopilotPresetIdsForTheme(
  style: string,
  themes: string[],
  songContext?: AiSongContext,
): EventModePresetId[] {
  const haystack = [
    style,
    ...themes,
    songContext?.title,
    songContext?.artist,
    songContext?.genre,
    songContext?.summary,
  ]
    .join(" ")
    .toLowerCase();
  const presets: EventModePresetId[] = [];

  addMatchingPreset(presets, haystack);

  return presets.length ? presets.slice(0, 5) : DEFAULT_PRESETS;
}

function addMatchingPreset(
  presets: EventModePresetId[],
  haystack: string,
): void {
  if (/\b(yoga|meditation|breath|calm|relax|zen|spa)\b/u.test(haystack)) {
    pushPreset(presets, "yoga", "ambient", "nature");
  }

  if (/\b(ambient|downtempo|chill|slow|sleep|soundscape)\b/u.test(haystack)) {
    pushPreset(presets, "ambient", "nature");
  }

  if (
    /\b(nature|forest|ocean|water|mountain|sunrise|plants)\b/u.test(haystack)
  ) {
    pushPreset(presets, "nature", "ambient", "yoga");
  }

  if (/\b(rap|hip hop|hip-hop|trap|drill|street|urban)\b/u.test(haystack)) {
    pushPreset(presets, "rap", "dancer", "crowd");
  }

  if (/\b(dinner|lounge|bar|restaurant|cocktail|warm)\b/u.test(haystack)) {
    pushPreset(presets, "dinner", "ambient", "open");
  }

  if (/\b(retro|vintage|commercial|werbespot|80s|90s)\b/u.test(haystack)) {
    pushPreset(presets, "retro", "party");
  }

  if (
    /\b(techno|rave|trance|acid|industrial|warehouse|club)\b/u.test(haystack)
  ) {
    pushPreset(presets, "techno", "crowd", "dancer", "club");
  }

  if (
    /\b(house|party|dance|dancing|friends|euphoric|festival)\b/u.test(haystack)
  ) {
    pushPreset(presets, "party", "dancer", "crowd");
  }
}

function pushPreset(
  presets: EventModePresetId[],
  ...candidates: EventModePresetId[]
): void {
  for (const candidate of candidates) {
    if (!presets.includes(candidate)) {
      presets.push(candidate);
    }
  }
}
