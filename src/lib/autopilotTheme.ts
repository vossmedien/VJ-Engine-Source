import {
  EMPTY_AI_SONG_CONTEXT,
  songContextSearchTerm,
  type AiSongContext,
} from "./aiSongContext";

export const MAX_AUTOPILOT_THEMES = 12;

export function cleanAutopilotThemes(themes: string[]): string[] {
  return themes
    .map((theme) => theme.trim())
    .filter(Boolean)
    .slice(0, MAX_AUTOPILOT_THEMES);
}

export function buildAutopilotSearchStyle(
  style: string,
  themes: string[],
  songContext: AiSongContext = EMPTY_AI_SONG_CONTEXT,
): string {
  return [
    style.trim(),
    ...cleanAutopilotThemes(themes),
    songContextSearchTerm(songContext),
  ]
    .filter(Boolean)
    .join(", ");
}

export function buildAutopilotNote(
  style: string,
  themes: string[],
  note = "",
): string {
  const cleanThemes = cleanAutopilotThemes(themes);

  return [
    style.trim() ? `Main theme: ${style.trim()}` : "",
    cleanThemes.length ? `Specific motifs: ${cleanThemes.join(" | ")}` : "",
    note.trim(),
  ]
    .filter(Boolean)
    .join(". ");
}

export function buildAutopilotAiNotes(
  style: string,
  themes: string[],
  note = "",
): string[] {
  const mainTheme = style.trim() ? `Main theme: ${style.trim()}` : "";
  const sharedNote = note.trim();
  const cleanThemes = cleanAutopilotThemes(themes);

  if (!cleanThemes.length) {
    return [[mainTheme, sharedNote].filter(Boolean).join(". ")].filter(Boolean);
  }

  return cleanThemes.map((theme) =>
    [mainTheme, `Specific motif: ${theme}`, sharedNote]
      .filter(Boolean)
      .join(". "),
  );
}

export type AutopilotAiNoteRequest = {
  note: string;
  referenceImageIds: string[];
};

export function buildAutopilotAiNoteRequests(
  style: string,
  themes: string[],
  referenceImageIdsByTheme: string[][] = [],
  note = "",
): AutopilotAiNoteRequest[] {
  return buildAutopilotAiNotes(style, themes, note).map((item, index) => ({
    note: item,
    referenceImageIds: uniqueReferenceImageIds(
      referenceImageIdsByTheme[index] ?? [],
    ),
  }));
}

function uniqueReferenceImageIds(ids: string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))].slice(0, 3);
}
