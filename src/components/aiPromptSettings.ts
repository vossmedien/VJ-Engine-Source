import type { BeatClockState } from "../lib/beatClock";
import {
  EMPTY_AI_SONG_CONTEXT,
  songContextPrompt,
  type AiSongContext,
} from "../lib/aiSongContext";

export type AiStyleId = "photoreal" | "cinematic" | "analog" | "surreal";
export type AiLightingId = "club" | "neon" | "dark" | "warm";
export type AiCameraId = "handheld" | "steady" | "slowMotion" | "wide";

export const AI_STYLE_IDS: AiStyleId[] = [
  "photoreal",
  "cinematic",
  "analog",
  "surreal",
];
export const AI_LIGHTING_IDS: AiLightingId[] = ["club", "neon", "dark", "warm"];
export const AI_CAMERA_IDS: AiCameraId[] = [
  "handheld",
  "steady",
  "slowMotion",
  "wide",
];

const AI_STYLE_PROMPTS: Record<AiStyleId, string> = {
  photoreal: "photorealistic live-action footage",
  cinematic: "cinematic live-action footage with rich contrast",
  analog: "analog VHS-style live-action footage with tasteful grain",
  surreal: "surreal live-action club footage with believable physics",
};

const AI_LIGHTING_PROMPTS: Record<AiLightingId, string> = {
  club: "authentic club lighting",
  neon: "neon accents and saturated colored light",
  dark: "dark industrial low-key lighting",
  warm: "warm amber club lighting",
};

const AI_CAMERA_PROMPTS: Record<AiCameraId, string> = {
  handheld: "handheld camera movement in the crowd",
  steady: "steady cinematic camera movement",
  slowMotion: "subtle slow-motion movement",
  wide: "wide-angle view with many people visible",
};

export function buildAiPrompt({
  basePrompt,
  beatClockState,
  camera,
  includeLiveContext,
  lighting,
  songContext = EMPTY_AI_SONG_CONTEXT,
  style,
}: {
  basePrompt: string;
  beatClockState: BeatClockState;
  camera: AiCameraId;
  includeLiveContext: boolean;
  lighting: AiLightingId;
  songContext?: AiSongContext;
  style: AiStyleId;
}): string {
  return [
    basePrompt.trim(),
    `Style: ${AI_STYLE_PROMPTS[style]}.`,
    `Lighting: ${AI_LIGHTING_PROMPTS[lighting]}.`,
    `Camera: ${AI_CAMERA_PROMPTS[camera]}.`,
    includeLiveContext ? liveContextPrompt(beatClockState) : "",
    songContextPrompt(songContext),
    motionQualityPrompt(beatClockState),
    "Real moving video, no still image, no slideshow, no text overlays.",
  ]
    .filter(Boolean)
    .join(" ");
}

function motionQualityPrompt(beatClockState: BeatClockState): string {
  const bpm = beatClockState.bpm
    ? ` near ${Math.round(beatClockState.bpm)} BPM`
    : "";

  return [
    "Motion quality:",
    [
      "visible dancer accents, camera pushes, and light pulses",
      `on a steady 4/4 beat${bpm}.`,
    ].join(" "),
    "No frozen frames, repeated stills, stop-motion jitter, or pure camera shake.",
    "Keep the end loopable for a quick soft crossfade.",
  ].join(" ");
}

function liveContextPrompt(beatClockState: BeatClockState): string {
  const bpm = beatClockState.bpm ? `${beatClockState.bpm.toFixed(1)} BPM` : "";
  const confidence = `${Math.round(beatClockState.confidence * 100)}%`;
  const energy = `${Math.round(beatClockState.energy * 100)}%`;
  const low = `${Math.round(beatClockState.bands.low * 100)}%`;

  return (
    [
      "Live music context:",
      bpm,
      `beat confidence ${confidence}`,
      `energy ${energy}`,
      `bass intensity ${low}`,
      `source ${beatClockState.mode}`,
    ]
      .filter(Boolean)
      .join(" ") + "."
  );
}
