import { Bot, Loader2, Sparkles, XCircle } from "lucide-react";
import { useState } from "react";
import type { Messages } from "../i18n";
import type { AiSongContext } from "../lib/aiSongContext";
import { JobSummary, SelectField } from "./OperationControls";
import { PromptPreview } from "./PromptPreview";
import { SongContextFields } from "./SongContextFields";
import { songContextPreviewItems } from "./songContextPreview";
import {
  AI_CAMERA_IDS,
  AI_LIGHTING_IDS,
  AI_STYLE_IDS,
  type AiCameraId,
  type AiLightingId,
  type AiStyleId,
} from "./aiPromptSettings";

type OperationsAiPanelProps = {
  aiCamera: AiCameraId;
  aiLighting: AiLightingId;
  aiStyle: AiStyleId;
  includeLiveContext: boolean;
  latestAiJob: AiVideoJobStatus | null;
  messages: Messages;
  cancelling: boolean;
  mockPending: boolean;
  playNext: boolean;
  prompt: string;
  promptPreview: string;
  realPending: boolean;
  running: boolean;
  seconds: number;
  songContext: AiSongContext;
  onAiCameraChange: (value: AiCameraId) => void;
  onAiLightingChange: (value: AiLightingId) => void;
  onAiStyleChange: (value: AiStyleId) => void;
  onCancel: () => void;
  onIncludeLiveContextChange: (checked: boolean) => void;
  onPlayNextChange: (checked: boolean) => void;
  onPromptChange: (value: string) => void;
  onSecondsChange: (value: number) => void;
  onSongContextChange: (context: AiSongContext) => void;
  onStart: (mock: boolean) => void;
};

export function OperationsAiPanel({
  aiCamera,
  aiLighting,
  aiStyle,
  includeLiveContext,
  latestAiJob,
  messages,
  cancelling,
  mockPending,
  onAiCameraChange,
  onAiLightingChange,
  onAiStyleChange,
  onCancel,
  onIncludeLiveContextChange,
  onPlayNextChange,
  onPromptChange,
  onSecondsChange,
  onSongContextChange,
  onStart,
  playNext,
  prompt,
  promptPreview,
  realPending,
  running,
  seconds,
  songContext,
}: OperationsAiPanelProps) {
  const [costConfirmed, setCostConfirmed] = useState(false);
  const estimatedCost = seconds * 0.1;

  return (
    <div className="operations-block operations-ai">
      <h3>{messages.operations.aiPrompt}</h3>
      <textarea
        value={prompt}
        onChange={(event) => onPromptChange(event.currentTarget.value)}
      />
      <div className="operations-fields operations-ai-presets">
        <SelectField
          label={messages.operations.aiStyle}
          options={AI_STYLE_IDS.map((id) => ({
            label: messages.operations.aiStyleOptions[id],
            value: id,
          }))}
          value={aiStyle}
          onChange={onAiStyleChange}
        />
        <SelectField
          label={messages.operations.aiLighting}
          options={AI_LIGHTING_IDS.map((id) => ({
            label: messages.operations.aiLightingOptions[id],
            value: id,
          }))}
          value={aiLighting}
          onChange={onAiLightingChange}
        />
        <SelectField
          label={messages.operations.aiCamera}
          options={AI_CAMERA_IDS.map((id) => ({
            label: messages.operations.aiCameraOptions[id],
            value: id,
          }))}
          value={aiCamera}
          onChange={onAiCameraChange}
        />
      </div>
      <label className="operations-context-toggle">
        <input
          checked={includeLiveContext}
          type="checkbox"
          onChange={(event) =>
            onIncludeLiveContextChange(event.currentTarget.checked)
          }
        />
        <span>{messages.operations.aiUseLiveContext}</span>
      </label>
      <SongContextFields
        context={songContext}
        messages={messages}
        variant="desktop"
        onChange={onSongContextChange}
      />
      <PromptPreview
        hint={messages.operations.promptPreviewHint}
        items={[
          {
            label: messages.operations.promptPreviewPrompt,
            value: promptPreview,
          },
          ...songContextPreviewItems(messages, songContext),
        ]}
        title={messages.operations.promptPreview}
        variant="desktop"
      />
      <div className="operations-inline">
        <label>
          <span>{messages.operations.aiSeconds}</span>
          <input
            max="10"
            min="3"
            type="number"
            value={seconds}
            onChange={(event) =>
              onSecondsChange(Number(event.currentTarget.value))
            }
          />
        </label>
        <label>
          <input
            checked={playNext}
            type="checkbox"
            onChange={(event) => onPlayNextChange(event.currentTarget.checked)}
          />
          <span>{messages.operations.aiPlayNext}</span>
        </label>
      </div>
      <p className="operation-note">
        {messages.operations.aiCost}: ${estimatedCost.toFixed(2)}
      </p>
      <label className="operations-context-toggle">
        <input
          checked={costConfirmed}
          disabled={running}
          type="checkbox"
          onChange={(event) => setCostConfirmed(event.currentTarget.checked)}
        />
        <span>
          {formatOperationText(messages.operations.remoteAiCostConfirm, {
            cost: `$${estimatedCost.toFixed(2)}`,
          })}
        </span>
      </label>
      <div className="operations-actions">
        <button
          className={running ? "ops-button pending" : "ops-button"}
          disabled={running || !costConfirmed}
          type="button"
          onClick={() => onStart(false)}
        >
          {realPending ? (
            <Loader2 className="spin-icon" size={16} />
          ) : (
            <Sparkles size={16} />
          )}
          <span>
            {realPending
              ? messages.operations.aiGenerating
              : messages.operations.aiGenerate}
          </span>
        </button>
        <button
          className={
            running ? "ops-button secondary pending" : "ops-button secondary"
          }
          disabled={running}
          type="button"
          onClick={() => onStart(true)}
        >
          {mockPending ? (
            <Loader2 className="spin-icon" size={16} />
          ) : (
            <Bot size={16} />
          )}
          <span>{messages.operations.aiMock}</span>
        </button>
        {running ? (
          <button
            aria-busy={cancelling}
            className={
              cancelling
                ? "ops-button secondary danger cancelling"
                : "ops-button secondary danger"
            }
            disabled={cancelling}
            type="button"
            onClick={onCancel}
          >
            {cancelling ? (
              <Loader2 className="spin-icon" size={16} />
            ) : (
              <XCircle size={16} />
            )}
            <span>
              {cancelling
                ? messages.operations.cancelRunPending
                : messages.operations.cancelRun}
            </span>
          </button>
        ) : null}
      </div>
      <JobSummary
        label={messages.operations.latestAiJob}
        status={latestAiJob?.status}
        statusLabels={messages.operations.status}
      />
    </div>
  );
}

function formatOperationText(
  template: string,
  values: Record<string, number | string>,
): string {
  return Object.entries(values).reduce(
    (current, [key, value]) => current.replace(`{${key}}`, String(value)),
    template,
  );
}
