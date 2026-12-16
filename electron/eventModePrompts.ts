import { aiPromptQualityDirections } from "./aiVideoPromptQuality";
import type { AiVideoTrackContext } from "./aiVideoJobs";

export type EventModePresetId =
  | "open"
  | "party"
  | "techno"
  | "crowd"
  | "laser"
  | "dancer"
  | "retro"
  | "club"
  | "rap"
  | "yoga"
  | "ambient"
  | "nature"
  | "dinner";

export type EventModeNote = {
  text: string;
  referenceImageIds: string[];
};

export type EventModePromptPlan = {
  presetId: EventModePresetId;
  presetLabel: string;
  prompt: string;
  referenceImageIds?: string[];
  title: string;
};

type EventPreset = {
  label: string;
  prompt: string;
  motionPrompt: string;
};

export const DEFAULT_EVENT_PRESETS: EventModePresetId[] = [
  "open",
  "party",
  "ambient",
];

const EVENT_PRESETS: Record<EventModePresetId, EventPreset> = {
  open: {
    label: "Open",
    prompt:
      "music-driven live-action visuals, real moving scenes, atmospheric light",
    motionPrompt:
      "Keep the subject matter adaptable to the supplied theme and track mood.",
  },
  party: {
    label: "Party",
    prompt:
      "warm party atmosphere, friends moving together, colorful practical light",
    motionPrompt:
      "Use social movement, smiles, hands, room details, and natural rhythm.",
  },
  techno: {
    label: "Techno",
    prompt:
      "dark techno space, softened light pulses, haze, intense physical motion",
    motionPrompt:
      "Use body accents, light hits, and camera pushes that feel locked to BPM.",
  },
  crowd: {
    label: "Crowd",
    prompt:
      "dense moving crowd, hands in the air, camera travelling through people",
    motionPrompt:
      "Use crowd waves, shoulder movement, reactions, and rhythmic silhouettes.",
  },
  laser: {
    label: "Laser",
    prompt:
      "laser tunnel, haze, silhouettes, light beams crossing real moving bodies",
    motionPrompt:
      "Make light changes musical without turning the clip into a static loop.",
  },
  dancer: {
    label: "Dancer",
    prompt:
      "expressive dancers, close-ups and wide shots, grounded natural motion",
    motionPrompt:
      "Let feet, shoulders, hands, and turns visibly phrase with the music.",
  },
  retro: {
    label: "Retro",
    prompt:
      "retro live-action footage, analog colors, archival energy, real people",
    motionPrompt:
      "Use period texture and continuous human movement, not slideshow edits.",
  },
  club: {
    label: "Club",
    prompt: "modern club interior, DJ light atmosphere, dancefloor momentum",
    motionPrompt: "Use cinematic camera movement and physical musical accents.",
  },
  rap: {
    label: "Rap",
    prompt:
      "urban hip hop atmosphere, street or studio energy, real performers",
    motionPrompt:
      "Use head nods, hand movement, walking shots, and confident camera rhythm.",
  },
  yoga: {
    label: "Yoga",
    prompt: "calm yoga flow, breath-led movement, soft natural or studio light",
    motionPrompt:
      "Use slow poses, fabric, breath, water, plants, and smooth camera drift.",
  },
  ambient: {
    label: "Ambient",
    prompt:
      "slow atmospheric visuals, meditative motion, soft light and texture",
    motionPrompt:
      "Let motion follow phrases and breathing rather than hard dance accents.",
  },
  nature: {
    label: "Nature",
    prompt:
      "natural landscapes, water, wind, leaves, clouds, and organic movement",
    motionPrompt:
      "Use continuous natural motion that can loop softly without hard resets.",
  },
  dinner: {
    label: "Dinner",
    prompt: "warm social evening atmosphere, table details, soft room movement",
    motionPrompt:
      "Use subtle people and light movement, relaxed pacing, and no club glare.",
  },
};

export function isEventPresetId(value: unknown): value is EventModePresetId {
  return typeof value === "string" && value in EVENT_PRESETS;
}

export function eventPresetSequence(
  presetIds: EventModePresetId[],
  targetCount: number,
): EventModePresetId[] {
  const sequence: EventModePresetId[] = [];

  for (let index = 0; index < targetCount; index += 1) {
    sequence.push(presetIds[index % presetIds.length] ?? "open");
  }

  return sequence;
}

export function buildEventPromptPlans(
  presetIds: EventModePresetId[],
  trackContext: AiVideoTrackContext,
  note: string | undefined,
  notes: EventModeNote[],
  seconds: number,
): EventModePromptPlan[] {
  return presetIds.map((presetId, index) => {
    const preset = EVENT_PRESETS[presetId];
    const title = eventClipTitle(preset.label, trackContext, index);
    const indexedNote = notes[index % notes.length];
    const noteText = indexedNote?.text ?? note;

    return {
      presetId,
      presetLabel: preset.label,
      referenceImageIds: indexedNote?.referenceImageIds,
      title,
      prompt: buildEventPrompt(preset, trackContext, noteText, seconds, index),
    };
  });
}

function buildEventPrompt(
  preset: EventPreset,
  trackContext: AiVideoTrackContext,
  note: string | undefined,
  seconds: number,
  index: number,
): string {
  const summaryLabel = trackContextSummaryLabel(trackContext);
  const contextSummary =
    trackContext.contextSummary || trackContext.lyricsSummary;
  const context = [
    trackContext.title ? `Track: ${trackContext.title}.` : "",
    trackContext.artist ? `Artist: ${trackContext.artist}.` : "",
    trackContext.genre ? `Genre: ${trackContext.genre}.` : "",
    trackContext.bpm ? `Approximate tempo: ${trackContext.bpm} BPM.` : "",
    contextSummary ? `${summaryLabel}: ${contextSummary}.` : "",
    contextSummary
      ? [
          "Use the song summary as mood and scene direction only;",
          "do not quote lyrics or render lyric text.",
        ].join(" ")
      : "",
    note ? `Event note: ${note}.` : "",
  ].filter(Boolean);

  return [
    `Create a ${seconds} second ${preset.label} VJ clip for a music-driven set.`,
    preset.prompt,
    preset.motionPrompt,
    ...aiPromptQualityDirections({
      index,
      note,
      presetLabel: preset.label,
      trackContext,
    }),
    [
      "Avoid still images, slideshows, text overlays, logos,",
      "watermarks, and stock-photo looks.",
    ].join(" "),
    "Keep the motion loopable, seamless, and suitable for soft crossfades.",
    ...context,
  ].join(" ");
}

function trackContextSummaryLabel(trackContext: AiVideoTrackContext): string {
  if (trackContext.contextSource === "web-summary") {
    return "Web/metadata summary";
  }

  if (trackContext.contextSource === "metadata") {
    return "Metadata summary";
  }

  return "Song/Lyrics summary";
}

function eventClipTitle(
  presetLabel: string,
  trackContext: AiVideoTrackContext,
  index: number,
): string {
  const suffix = trackContext.title
    ? ` - ${trackContext.title}`
    : ` ${index + 1}`;
  return `AI ${presetLabel}${suffix}`.slice(0, 160);
}
