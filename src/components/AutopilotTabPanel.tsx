import {
  ImagePlus,
  Loader2,
  ListPlus,
  Plus,
  Trash2,
  XCircle,
} from "lucide-react";
import { useRef } from "react";
import type { Messages } from "../i18n";
import type { AutopilotPlan } from "../lib/autopilotPlan";
import type { AutopilotSetProgress as SetProgress } from "../lib/autopilotSetProgress";
import type { AiSongContext } from "../lib/aiSongContext";
import { AutopilotFlowPlan } from "./AutopilotFlowPlan";
import { AutopilotSetProgress } from "./AutopilotSetProgress";
import { AiBudgetSummaryCard } from "./AiBudgetSummaryCard";
import { JobSummary, NumberField } from "./OperationControls";
import { PromptPreview } from "./PromptPreview";
import { SongContextFields } from "./SongContextFields";
import { buildAutopilotCostMetric } from "./autopilotCostMetric";
import { referenceImageSrc } from "./remoteAiReferenceImages";
import { songContextPreviewItems } from "./songContextPreview";

type AutopilotTabPanelProps = {
  activeSourceCount: number;
  aiBudget: AiVideoBudgetSummary | null;
  aiConfigured: boolean;
  aiEnabled: boolean;
  aiClipCount: number;
  budgetExceeded: boolean;
  budgetUsd: number;
  cancelling: boolean;
  discoveryProviders: ProviderOpsStatus[];
  eventMock: boolean;
  eventPresetIds: EventModePresetId[];
  latestEventRun: EventModeRunStatus | null;
  latestRun: CuratorRunStatus | null;
  maxDuration: number;
  messages: Messages;
  minDuration: number;
  plan: AutopilotPlan;
  quality: number;
  rejectTerms: string;
  referenceImageBaseUrl: string;
  referenceImages: AiReferenceImageStatus[];
  referenceImageToken: string;
  running: boolean;
  runtimeMinutes: number;
  selectedProviderIds: string[];
  setProgress: SetProgress;
  style: string;
  searchPreview: string;
  songContext: AiSongContext;
  themes: string[];
  themeReferenceIds: string[][];
  totalAiCost: number;
  uploadingReferenceIndex: number | null;
  onAddTheme: () => void;
  onAiEnabledChange: (checked: boolean) => void;
  onBudgetUsdChange: (value: number) => void;
  onCancel: () => void;
  onEventMockChange: (checked: boolean) => void;
  onMaxDurationChange: (value: number) => void;
  onMinDurationChange: (value: number) => void;
  onProviderToggle: (providerId: string, checked: boolean) => void;
  onQualityChange: (value: number) => void;
  onRejectTermsChange: (value: string) => void;
  onRemoveTheme: (index: number) => void;
  onRuntimeMinutesChange: (value: number) => void;
  onStart: () => void;
  onStyleChange: (value: string) => void;
  onSongContextChange: (context: AiSongContext) => void;
  onThemeChange: (index: number, value: string) => void;
  onUploadThemeReference: (
    file: File | null | undefined,
    index: number,
  ) => void;
};

export function AutopilotTabPanel({
  activeSourceCount,
  aiBudget,
  aiConfigured,
  aiEnabled,
  aiClipCount,
  budgetExceeded,
  budgetUsd,
  cancelling,
  discoveryProviders,
  eventMock,
  eventPresetIds,
  latestEventRun,
  latestRun,
  maxDuration,
  messages,
  minDuration,
  plan,
  quality,
  rejectTerms,
  referenceImageBaseUrl,
  referenceImages,
  referenceImageToken,
  running,
  runtimeMinutes,
  selectedProviderIds,
  setProgress,
  style,
  searchPreview,
  songContext,
  themes,
  themeReferenceIds,
  totalAiCost,
  uploadingReferenceIndex,
  onAddTheme,
  onAiEnabledChange,
  onBudgetUsdChange,
  onCancel,
  onEventMockChange,
  onMaxDurationChange,
  onMinDurationChange,
  onProviderToggle,
  onQualityChange,
  onRejectTermsChange,
  onRemoveTheme,
  onRuntimeMinutesChange,
  onStart,
  onStyleChange,
  onSongContextChange,
  onThemeChange,
  onUploadThemeReference,
}: AutopilotTabPanelProps) {
  const referenceFileInputRef = useRef<HTMLInputElement | null>(null);
  const referenceUploadIndexRef = useRef(0);
  const aiBlocked = Boolean(
    aiEnabled && aiConfigured && aiBudget?.providerBlocked,
  );
  const aiActive = aiEnabled && aiConfigured && !aiBlocked;
  const showAiBudget = (aiActive && !eventMock) || aiBlocked;
  const sourceSummary = buildSourceSummary({
    aiActive,
    discoveryProviders,
    messages,
    selectedProviderIds,
  });
  const discoverySourceCount = activeDiscoverySourceCount({
    discoveryProviders,
    selectedProviderIds,
  });
  const discoveryClipCount = discoverySourceCount ? plan.targetCount : 0;
  const plannedClipCount = discoveryClipCount + (aiActive ? aiClipCount : 0);
  const commandStatus = cancelling
    ? "cancelling"
    : running
      ? "running"
      : activeSourceCount <= 0
        ? "needs-source"
        : "ready";
  const commandStatusLabel =
    commandStatus === "cancelling"
      ? messages.operations.cancelRunPending
      : commandStatus === "running"
        ? messages.operations.autopilotStateRunning
        : commandStatus === "needs-source"
          ? messages.operations.autopilotStateNeedsSource
          : messages.operations.autopilotStateReady;
  const costMetric = buildAutopilotCostMetric({
    budgetUsd,
    eventMock,
    messages,
    totalAiCost,
  });
  const lastMetricLabel = aiActive
    ? costMetric.label
    : messages.operations.autopilotActiveSources;
  const lastMetricValue = aiActive
    ? costMetric.value
    : String(activeSourceCount);

  return (
    <div className="operations-block autopilot-block">
      <section className={`autopilot-command-card ${commandStatus}`}>
        <div className="autopilot-command-top">
          <div className="autopilot-command-copy">
            <strong>{messages.operations.autopilotCommandTitle}</strong>
            <span>{messages.operations.autopilotCommandSubtitle}</span>
          </div>
          <span className={`autopilot-state-pill ${commandStatus}`}>
            {commandStatusLabel}
          </span>
        </div>
        <div className="autopilot-command-metrics">
          <AutopilotMetric
            label={messages.operations.autopilotDurationMinutes}
            value={`${runtimeMinutes}m`}
          />
          <AutopilotMetric
            label={messages.operations.targetCount}
            value={String(plannedClipCount)}
            hint={messages.operations.autopilotAutoCalculated}
          />
          <AutopilotMetric
            label={messages.operations.maxDownloads}
            value={String(plan.maxDownloads)}
            hint={messages.operations.autopilotAutoCalculated}
          />
          <AutopilotMetric label={lastMetricLabel} value={lastMetricValue} />
        </div>
        <div className="autopilot-source-strip">
          <span>{messages.operations.autopilotSelectedSources}</span>
          <strong>{sourceSummary}</strong>
        </div>
        <AutopilotSetProgress messages={messages} progress={setProgress} />
        <div
          aria-label={messages.operations.autopilotBreakdown}
          className="autopilot-plan-summary"
        >
          <span>
            <em>{discoveryClipCount}</em>
            <strong>{messages.operations.autopilotDiscoveryClips}</strong>
          </span>
          {aiActive ? (
            <span>
              <em>{aiClipCount}</em>
              <strong>{messages.operations.autopilotAiClips}</strong>
            </span>
          ) : null}
          <span>
            <em>{activeSourceCount}</em>
            <strong>{messages.operations.autopilotActiveSources}</strong>
          </span>
        </div>
        <AutopilotFlowPlan
          aiClipCount={aiClipCount}
          aiEnabled={aiActive}
          discoveryClipCount={discoveryClipCount}
          discoverySourceCount={discoverySourceCount}
          messages={messages}
          runtimeMinutes={runtimeMinutes}
          totalClipCount={plannedClipCount}
        />
        {activeSourceCount <= 0 ? (
          <p className="operation-note warning-note">
            {messages.operations.remoteAutopilotSourceRequired}
          </p>
        ) : null}
        <div className="autopilot-command-actions">
          <button
            className={running ? "ops-button pending" : "ops-button"}
            disabled={
              running ||
              (aiActive && budgetExceeded) ||
              activeSourceCount <= 0 ||
              (aiActive && !eventPresetIds.length)
            }
            type="button"
            onClick={onStart}
          >
            {running ? (
              <Loader2 className="spin-icon" size={16} />
            ) : (
              <ListPlus size={16} />
            )}
            <span>
              {running
                ? messages.operations.autopilotRunning
                : messages.operations.autopilotStart}
            </span>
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
          <JobSummary
            label={messages.operations.latestRun}
            status={latestEventRun?.status ?? latestRun?.status}
            statusLabels={messages.operations.status}
          />
        </div>
      </section>

      <div className="autopilot-config-grid">
        <section className="autopilot-section">
          <h4>{messages.operations.autopilotSourceMix}</h4>
          <p className="autopilot-section-note">
            {messages.operations.autopilotSourceMixHint}
          </p>
          <div className="autopilot-source-choice">
            {discoveryProviders.map((provider) => (
              <AutopilotSourceOption
                checked={
                  provider.configured &&
                  selectedProviderIds.includes(provider.id)
                }
                configured={provider.configured}
                key={provider.id}
                name={provider.name}
                statusConfigured={messages.operations.configured}
                statusMissing={messages.operations.missingKey}
                typeLabel={providerTypeLabel(messages, provider.kind)}
                onChange={(checked) => onProviderToggle(provider.id, checked)}
              />
            ))}
            <AutopilotSourceOption
              checked={aiActive}
              configured={aiConfigured && !aiBlocked}
              name={messages.operations.autopilotAiSource}
              statusConfigured={messages.operations.configured}
              statusMissing={
                aiBlocked
                  ? messages.operations.aiProviderSpendCapTitle
                  : messages.operations.missingKey
              }
              typeLabel={messages.operations.autopilotSourceTypeAi}
              onChange={onAiEnabledChange}
            />
          </div>
        </section>

        <section className="autopilot-section">
          <h4>{messages.operations.autopilotRuntime}</h4>
          <div className="operations-fields">
            <NumberField
              label={messages.operations.autopilotDurationMinutes}
              max={480}
              min={10}
              value={runtimeMinutes}
              onChange={onRuntimeMinutesChange}
            />
            {aiActive ? (
              <NumberField
                label={messages.operations.autopilotBudget}
                max={100}
                min={0}
                step={0.5}
                value={budgetUsd}
                onChange={onBudgetUsdChange}
              />
            ) : null}
          </div>
          <div
            aria-label={messages.operations.autopilotPlan}
            className="autopilot-plan-summary"
          >
            <span>
              <em>{plan.bufferCount}</em>
              <strong>{messages.operations.bufferClips}</strong>
            </span>
            <span>
              <em>{formatPlanDuration(plan.estimatedClipSeconds)}</em>
              <strong>{messages.operations.estimatedClipDuration}</strong>
            </span>
            {aiActive ? (
              <span>
                <em>{aiClipCount}</em>
                <strong>{messages.operations.autopilotAiClips}</strong>
              </span>
            ) : (
              <span>
                <em>{activeSourceCount}</em>
                <strong>{messages.operations.autopilotActiveSources}</strong>
              </span>
            )}
          </div>
          {aiActive ? (
            <div className="operations-inline">
              <label>
                <input
                  checked={eventMock}
                  type="checkbox"
                  onChange={(event) =>
                    onEventMockChange(event.currentTarget.checked)
                  }
                />
                <span>{messages.operations.eventMock}</span>
              </label>
              <span className="operation-note">
                {messages.operations.eventCost}: ${totalAiCost.toFixed(2)}
              </span>
            </div>
          ) : null}
          {aiActive && budgetExceeded ? (
            <p className="operation-note warning-note">
              {messages.operations.autopilotBudgetExceeded}
            </p>
          ) : null}
          {showAiBudget ? (
            <AiBudgetSummaryCard budget={aiBudget} messages={messages} />
          ) : null}
          {aiActive ? (
            <p className="operation-note">
              {messages.operations.eventNoHardCut}
            </p>
          ) : null}
        </section>

        <section className="autopilot-section autopilot-theme-section">
          <h4>{messages.operations.autopilotTheme}</h4>
          <label className="operations-field operations-field-wide">
            <span>{messages.operations.discoveryStyle}</span>
            <input
              type="text"
              value={style}
              onChange={(event) => onStyleChange(event.currentTarget.value)}
            />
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
                label: messages.operations.promptPreviewSearch,
                value: searchPreview,
              },
              {
                label: messages.operations.promptPreviewAutopilot,
                value: buildAutopilotPreview(style, themes),
              },
              ...songContextPreviewItems(messages, songContext),
            ]}
            title={messages.operations.promptPreview}
            variant="desktop"
          />
          <div className="autopilot-theme-list">
            <input
              ref={referenceFileInputRef}
              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
              hidden
              type="file"
              onChange={(event) => {
                onUploadThemeReference(
                  event.currentTarget.files?.[0],
                  referenceUploadIndexRef.current,
                );
                event.currentTarget.value = "";
              }}
            />
            <span>
              {aiActive
                ? messages.operations.autopilotThemes
                : messages.operations.autopilotSearchThemes}
            </span>
            {themes.map((theme, index) => (
              <div className="autopilot-theme-item" key={index}>
                <label className="autopilot-theme-row">
                  <input
                    placeholder={messages.operations.autopilotThemePlaceholder}
                    type="text"
                    value={theme}
                    onChange={(event) =>
                      onThemeChange(index, event.currentTarget.value)
                    }
                  />
                  {aiActive ? (
                    <button
                      aria-busy={uploadingReferenceIndex === index}
                      aria-label={messages.operations.aiUploadReferenceImage}
                      className="autopilot-theme-image-button"
                      disabled={
                        uploadingReferenceIndex !== null || !referenceImageToken
                      }
                      title={messages.operations.aiUploadReferenceImage}
                      type="button"
                      onClick={() => {
                        referenceUploadIndexRef.current = index;
                        referenceFileInputRef.current?.click();
                      }}
                    >
                      {uploadingReferenceIndex === index ? (
                        <Loader2 className="spin-icon" size={14} />
                      ) : (
                        <ImagePlus size={14} />
                      )}
                    </button>
                  ) : null}
                  <button
                    aria-label={messages.operations.autopilotRemoveTheme}
                    disabled={themes.length <= 1}
                    title={messages.operations.autopilotRemoveTheme}
                    type="button"
                    onClick={() => onRemoveTheme(index)}
                  >
                    <Trash2 size={14} />
                  </button>
                </label>
                {themeReferenceIds[index]?.length ? (
                  <div className="autopilot-theme-images">
                    {themeReferenceIds[index]?.map((id) => {
                      const image = referenceImages.find(
                        (candidate) => candidate.id === id,
                      );

                      return image ? (
                        <img
                          alt=""
                          key={id}
                          src={referenceImageSrc(
                            image,
                            referenceImageToken,
                            referenceImageBaseUrl,
                          )}
                        />
                      ) : null;
                    })}
                  </div>
                ) : null}
              </div>
            ))}
            <button
              className="ops-button secondary"
              type="button"
              onClick={onAddTheme}
            >
              <Plus size={15} />
              <span>{messages.operations.autopilotAddTheme}</span>
            </button>
          </div>
        </section>
      </div>

      <details className="autopilot-section autopilot-advanced">
        <summary>
          <span>{messages.operations.autopilotAdvanced}</span>
          <em>{messages.operations.autopilotAdvancedHint}</em>
        </summary>
        <div className="operations-fields">
          <NumberField
            label={messages.operations.minDuration}
            max={600}
            min={3}
            value={minDuration}
            onChange={onMinDurationChange}
          />
          <NumberField
            label={messages.operations.maxDuration}
            max={900}
            min={minDuration}
            value={maxDuration}
            onChange={onMaxDurationChange}
          />
          <NumberField
            label={messages.operations.quality}
            max={1}
            min={0}
            step={0.05}
            value={quality}
            onChange={onQualityChange}
          />
        </div>
        <label className="operations-field operations-field-wide">
          <span>{messages.operations.rejectTerms}</span>
          <input
            type="text"
            value={rejectTerms}
            onChange={(event) => onRejectTermsChange(event.currentTarget.value)}
          />
        </label>
      </details>
    </div>
  );
}

function buildAutopilotPreview(style: string, themes: string[]): string {
  return [style.trim(), ...themes.map((theme) => theme.trim())]
    .filter(Boolean)
    .join(" | ");
}

function AutopilotMetric({
  hint,
  label,
  value,
}: {
  hint?: string;
  label: string;
  value: string;
}) {
  return (
    <span>
      <em>{label}</em>
      <strong>{value}</strong>
      {hint ? <small>{hint}</small> : null}
    </span>
  );
}

function AutopilotSourceOption({
  checked,
  configured,
  name,
  statusConfigured,
  statusMissing,
  typeLabel,
  onChange,
}: {
  checked: boolean;
  configured: boolean;
  name: string;
  statusConfigured: string;
  statusMissing: string;
  typeLabel: string;
  onChange: (checked: boolean) => void;
}) {
  const className = configured
    ? "autopilot-source-option"
    : "autopilot-source-option disabled";

  return (
    <label className={className}>
      <input
        checked={checked}
        disabled={!configured}
        type="checkbox"
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span>
        <strong>{name}</strong>
        <em>{typeLabel}</em>
      </span>
      <small>{configured ? statusConfigured : statusMissing}</small>
    </label>
  );
}

function formatPlanDuration(seconds: number): string {
  if (seconds >= 60) {
    return `${Math.round(seconds / 60)}m`;
  }

  return `${seconds}s`;
}

function buildSourceSummary({
  aiActive,
  discoveryProviders,
  messages,
  selectedProviderIds,
}: {
  aiActive: boolean;
  discoveryProviders: ProviderOpsStatus[];
  messages: Messages;
  selectedProviderIds: string[];
}): string {
  const sourceNames = discoveryProviders
    .filter(
      (provider) =>
        provider.configured && selectedProviderIds.includes(provider.id),
    )
    .map((provider) => provider.name);

  if (aiActive) {
    sourceNames.push(messages.operations.autopilotAiSource);
  }

  return sourceNames.length
    ? sourceNames.join(", ")
    : messages.operations.autopilotNoSources;
}

function providerTypeLabel(
  messages: Messages,
  kind: ProviderOpsStatus["kind"],
): string {
  if (kind === "local") {
    return messages.operations.autopilotSourceTypeLocal;
  }

  if (kind === "stock") {
    return messages.operations.autopilotSourceTypeStock;
  }

  if (kind === "track") {
    return messages.operations.autopilotSourceTypeTrack;
  }

  return messages.operations.autopilotSourceTypeNetwork;
}

function activeDiscoverySourceCount({
  discoveryProviders,
  selectedProviderIds,
}: {
  discoveryProviders: ProviderOpsStatus[];
  selectedProviderIds: string[];
}): number {
  return discoveryProviders.filter(
    (provider) =>
      provider.configured && selectedProviderIds.includes(provider.id),
  ).length;
}
