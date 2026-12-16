export const DISCOVERY_PROVIDER_IDS = new Set([
  "local-folder",
  "youtube",
  "pexels",
  "pixabay",
]);

export const EVENT_PRESET_IDS: EventModePresetId[] = [
  "open",
  "party",
  "techno",
  "crowd",
  "laser",
  "dancer",
  "retro",
  "club",
  "rap",
  "yoga",
  "ambient",
  "nature",
  "dinner",
];

export const DEFAULT_AUTOPILOT_REJECT_TERMS =
  "static,visualizer,slideshow,image,photo,laser grid,strobe lights," +
  "flash warning,psytrance,tutorial,lyrics,podcast,stock footage," +
  "music video,free entry for ladies,must go night club,light show";

export function parseTerms(value: string): string[] {
  return value
    .split(",")
    .map((term) => term.trim())
    .filter(Boolean)
    .slice(0, 32);
}
