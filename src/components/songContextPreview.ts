import type { Messages } from "../i18n";
import {
  cleanSongContextSummary,
  type AiSongContext,
} from "../lib/aiSongContext";
import type { PromptPreviewItem } from "./PromptPreview";

export function songContextPreviewItems(
  messages: Messages,
  context: AiSongContext,
): PromptPreviewItem[] {
  const summary = cleanSongContextSummary(context);
  const track = songContextTrackPreview(messages, context);
  const value = [track, summary].filter(Boolean).join(" | ");

  return value
    ? [
        {
          label: messages.operations.promptPreviewSongContext,
          value,
        },
      ]
    : [];
}

function songContextTrackPreview(
  messages: Messages,
  context: AiSongContext,
): string {
  if (!context.enabled) {
    return "";
  }

  if (context.source === "live") {
    return messages.operations.aiSongContextSourceLive;
  }

  if (context.source === "lyrics") {
    return messages.operations.aiSongContextSourceLyrics;
  }

  if (context.source !== "track") {
    return "";
  }

  return [context.title, context.artist, context.genre]
    .map((value) => (value ?? "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" / ");
}
