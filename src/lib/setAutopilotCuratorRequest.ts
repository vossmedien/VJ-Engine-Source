import { buildAiTrackContext, type AiSongContext } from "./aiSongContext";
import { buildAutopilotAiRefillMetadata } from "./autopilotAiRefillMetadata";
import { setAutopilotRunFields } from "./autopilotRunRequest";
import {
  buildAutopilotAiNoteRequests,
  buildAutopilotNote,
} from "./autopilotTheme";

export type SetAutopilotCuratorRequestInput = {
  aiActive: boolean;
  aiBudgetBaselineUsd: number;
  aiBudgetUsd: number;
  aiConfirmedCost: boolean;
  aiMock: boolean;
  aiPresetIds: readonly string[];
  aiSeconds: number;
  bpm: number | null;
  maxDownloads: number;
  maxDurationSeconds: number;
  minDurationSeconds: number;
  minQualityScore: number;
  providers: readonly string[];
  rejectTags: readonly string[];
  runtimeMinutes: number;
  searchStyle: string;
  songContext: AiSongContext;
  style: string;
  targetCount: number;
  themes: string[];
  themeReferenceIds: string[][];
};

export function buildSetAutopilotCuratorRequest(
  input: SetAutopilotCuratorRequestInput,
): Record<string, unknown> {
  const runFields = setAutopilotRunFields({
    runtimeMinutes: input.runtimeMinutes,
    targetCount: input.targetCount,
  });
  const trackContext = buildAiTrackContext({
    bpm: input.bpm,
    genre: input.style,
    songContext: input.songContext,
  });

  return {
    style: input.searchStyle,
    providers: [...input.providers],
    targetCount: input.targetCount,
    targetDurationSeconds: input.runtimeMinutes * 60,
    maxDownloads: input.maxDownloads,
    perQueryLimit: 4,
    minDurationSeconds: input.minDurationSeconds,
    maxDurationSeconds: input.maxDurationSeconds,
    minQualityScore: input.minQualityScore,
    rejectTags: [...input.rejectTags],
    ...runFields,
    sourceMetadata: {
      ...runFields.sourceMetadata,
      ...buildAutopilotAiRefillMetadata({
        budgetBaselineUsd: input.aiBudgetBaselineUsd,
        budgetUsd: input.aiBudgetUsd,
        confirmedCost: input.aiConfirmedCost,
        enabled: input.aiActive,
        mock: input.aiMock,
        note: buildAutopilotNote(input.style, input.themes),
        notes: buildAutopilotAiNoteRequests(
          input.style,
          input.themes,
          input.themeReferenceIds,
        ),
        presetIds: input.aiPresetIds,
        referenceImageConsentConfirmed: input.themeReferenceIds.some(
          (ids) => ids.length > 0,
        ),
        seconds: input.aiSeconds,
        trackContext,
      }),
    },
  };
}
