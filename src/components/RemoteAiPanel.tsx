import { Bot, ImagePlus, Loader2, Sparkles, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Messages } from "../i18n";
import {
  buildAiTrackContext,
  EMPTY_AI_SONG_CONTEXT,
  type AiSongContext,
} from "../lib/aiSongContext";
import type { BeatClockState } from "../lib/beatClock";
import type { ReactNode } from "react";
import { SongContextFields } from "./SongContextFields";
import {
  AI_CAMERA_IDS,
  AI_LIGHTING_IDS,
  AI_STYLE_IDS,
  buildAiPrompt,
  type AiCameraId,
  type AiLightingId,
  type AiStyleId,
} from "./aiPromptSettings";
import { AiBudgetSummaryCard } from "./AiBudgetSummaryCard";
import type { PendingOperationAction } from "./operationActivity";
import { PromptPreview } from "./PromptPreview";
import {
  referenceImageSrc,
  referenceImageUploadUrl,
} from "./remoteAiReferenceImages";
import { fetchRemoteAiJson } from "./remoteAiRequests";
import { songContextPreviewItems } from "./songContextPreview";

type RemoteAiPanelProps = {
  beatClockState: BeatClockState | null;
  messages: Messages;
  token: string;
  onPendingActionChange?: (action: PendingOperationAction | null) => void;
};
type PendingRemoteAiJob = {
  abortController: AbortController;
  cancelled: boolean;
  jobId: string;
};

export function RemoteAiPanel({
  beatClockState,
  messages,
  onPendingActionChange,
  token,
}: RemoteAiPanelProps) {
  const [prompt, setPrompt] = useState(messages.operations.aiDefaultPrompt);
  const [aiStyle, setAiStyle] = useState<AiStyleId>("photoreal");
  const [aiLighting, setAiLighting] = useState<AiLightingId>("club");
  const [aiCamera, setAiCamera] = useState<AiCameraId>("handheld");
  const [includeLiveContext, setIncludeLiveContext] = useState(true);
  const [songContext, setSongContext] = useState<AiSongContext>(
    EMPTY_AI_SONG_CONTEXT,
  );
  const [playNext, setPlayNext] = useState(true);
  const [seconds, setSeconds] = useState(8);
  const [costConfirmed, setCostConfirmed] = useState(false);
  const [jobs, setJobs] = useState<AiVideoJobStatus[]>([]);
  const [budget, setBudget] = useState<AiVideoBudgetSummary | null>(null);
  const [referenceImages, setReferenceImages] = useState<
    AiReferenceImageStatus[]
  >([]);
  const [selectedReferenceImageIds, setSelectedReferenceImageIds] = useState<
    string[]
  >([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [uploadingReferenceImage, setUploadingReferenceImage] = useState(false);
  const referenceFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingJobRef = useRef<PendingRemoteAiJob | null>(null);
  const completedJobIdsRef = useRef<Set<string>>(new Set());
  const initialJobsObservedRef = useRef(false);

  const manualJobs = jobs.filter((job) => !job.eventRunId);
  const latestJob = manualJobs[0] ?? null;
  const runningJob = manualJobs.find(
    (job) => job.status === "queued" || job.status === "running",
  );
  const running = Boolean(runningJob) || starting;
  const visibleJob = runningJob ?? latestJob;
  const estimatedCost = seconds * 0.1;
  const promptPreview = useMemo(
    () =>
      buildAiPrompt({
        basePrompt: prompt,
        beatClockState: beatClockState ?? fallbackBeatClockState,
        camera: aiCamera,
        includeLiveContext: includeLiveContext && Boolean(beatClockState),
        lighting: aiLighting,
        songContext,
        style: aiStyle,
      }),
    [
      aiCamera,
      aiLighting,
      aiStyle,
      beatClockState,
      includeLiveContext,
      prompt,
      songContext,
    ],
  );
  const latestJobLabel = latestJob
    ? messages.operations.status[latestJob.status]
    : messages.operations.aiLatestIdle;

  const loadJobs = useCallback(async () => {
    const payload = await fetchRemoteAiJson<{
      ok?: boolean;
      budget?: AiVideoBudgetSummary | null;
      jobs?: AiVideoJobStatus[];
      error?: string;
    }>(`/api/ai-video/jobs?token=${encodeURIComponent(token)}`, messages);

    if (!payload.ok) {
      setError(payload.error ?? messages.remote.errors.commandFailed);
      return;
    }

    setError("");
    setBudget(payload.budget ?? null);
    setJobs(payload.jobs ?? []);
  }, [messages, token]);

  const loadReferenceImages = useCallback(async () => {
    const payload = await fetchRemoteAiJson<{
      ok?: boolean;
      images?: AiReferenceImageStatus[];
      error?: string;
    }>(
      `/api/ai-video/reference-images?token=${encodeURIComponent(token)}`,
      messages,
    );

    if (!payload.ok) {
      setError(payload.error ?? messages.remote.errors.commandFailed);
      return;
    }

    setReferenceImages(payload.images ?? []);
  }, [messages, token]);

  useEffect(() => {
    if (!token) {
      return;
    }

    let cancelled = false;
    const load = () => {
      void loadJobs().catch((requestError) => {
        if (!cancelled) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : String(requestError),
          );
        }
      });
      void loadReferenceImages().catch(() => {
        // Reference images are optional; job polling remains useful without them.
      });
    };
    const timer = window.setInterval(load, 2500);
    load();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [loadJobs, loadReferenceImages, token]);

  const uploadReferenceImage = useCallback(
    async (file: File | null | undefined) => {
      if (!file || uploadingReferenceImage) {
        return;
      }

      setUploadingReferenceImage(true);
      setError("");

      try {
        const response = await fetch(
          referenceImageUploadUrl(token, file.name),
          {
            method: "POST",
            headers: {
              "content-type": file.type || "application/octet-stream",
            },
            body: file,
          },
        );
        const payload = (await response.json()) as {
          ok?: boolean;
          image?: AiReferenceImageStatus;
          images?: AiReferenceImageStatus[];
          error?: string;
        };

        if (!payload.ok || !payload.image) {
          setError(payload.error ?? messages.remote.errors.commandFailed);
          return;
        }

        setReferenceImages(payload.images ?? [payload.image]);
        setSelectedReferenceImageIds((current) =>
          [payload.image!.id, ...current].slice(0, 3),
        );
      } catch (requestError) {
        setError(
          requestError instanceof Error
            ? requestError.message
            : String(requestError),
        );
      } finally {
        setUploadingReferenceImage(false);

        if (referenceFileInputRef.current) {
          referenceFileInputRef.current.value = "";
        }
      }
    },
    [messages, token, uploadingReferenceImage],
  );

  const toggleReferenceImage = useCallback((id: string) => {
    setSelectedReferenceImageIds((current) => {
      if (current.includes(id)) {
        return current.filter((currentId) => currentId !== id);
      }

      return [id, ...current].slice(0, 3);
    });
  }, []);

  useEffect(() => {
    if (!initialJobsObservedRef.current) {
      for (const job of manualJobs) {
        if (job.status !== "queued" && job.status !== "running") {
          completedJobIdsRef.current.add(job.id);
        }
      }

      initialJobsObservedRef.current = true;
      return;
    }

    const completedJob = manualJobs.find(
      (job) =>
        job.status === "completed" &&
        Boolean(job.assetId) &&
        !completedJobIdsRef.current.has(job.id),
    );

    if (!completedJob) {
      return;
    }

    completedJobIdsRef.current.add(completedJob.id);
    setNotice(remoteAiCompletedNotice(messages, completedJob));
  }, [manualJobs, messages]);

  const startJob = useCallback(
    async (mock: boolean) => {
      if (!mock && !costConfirmed) {
        setError(messages.operations.remoteAiCostRequired);
        return;
      }

      const tracker = {
        abortController: new AbortController(),
        cancelled: false,
        jobId: "",
      };
      pendingJobRef.current = tracker;
      setStarting(true);
      setCancelling(false);
      setNotice("");
      onPendingActionChange?.(mock ? "aiMock" : "ai");

      try {
        const payload = await fetchRemoteAiJson<{
          ok?: boolean;
          job?: AiVideoJobStatus;
          error?: string;
        }>(`/api/ai-video/jobs?token=${encodeURIComponent(token)}`, messages, {
          method: "POST",
          signal: tracker.abortController.signal,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            prompt: promptPreview,
            seconds,
            playNext,
            mock,
            confirmedCost: mock || costConfirmed,
            referenceImageConsentConfirmed:
              selectedReferenceImageIds.length > 0,
            referenceImageIds: selectedReferenceImageIds,
            trackContext: buildAiTrackContext({
              bpm: beatClockState?.bpm,
              genre: "",
              songContext,
            }),
          }),
        });

        if (!payload.ok || !payload.job) {
          setError(payload.error ?? messages.remote.errors.commandFailed);
          return;
        }

        tracker.jobId = payload.job.id;

        if (tracker.cancelled) {
          await cancelRemoteAiJob(payload.job.id, token, messages);
          await loadJobs();
          return;
        }

        setError("");
        setCostConfirmed(false);
        setNotice(remoteAiStartedNotice(messages, payload.job, mock));
        setJobs((current) => [payload.job as AiVideoJobStatus, ...current]);
        await loadJobs();
      } catch (requestError) {
        if (tracker.cancelled && isAbortError(requestError)) {
          setNotice(messages.operations.feedback.cancelRequested);
          return;
        }

        setError(
          requestError instanceof Error
            ? requestError.message
            : String(requestError),
        );
      } finally {
        if (pendingJobRef.current === tracker) {
          pendingJobRef.current = null;
        }

        setStarting(false);
        setCancelling(false);
        onPendingActionChange?.(null);
      }
    },
    [
      beatClockState,
      costConfirmed,
      loadJobs,
      messages,
      onPendingActionChange,
      playNext,
      promptPreview,
      seconds,
      selectedReferenceImageIds,
      songContext,
      token,
    ],
  );

  const cancelJob = useCallback(async () => {
    if (cancelling) {
      return;
    }

    const pendingJob = pendingJobRef.current;
    setCancelling(true);

    if (pendingJob) {
      pendingJob.cancelled = true;
      setNotice(messages.operations.feedback.cancelRequested);
    }

    if (!runningJob) {
      if (!pendingJob?.jobId) {
        pendingJob?.abortController.abort();
        pendingJobRef.current = null;
        setStarting(false);
        setCancelling(false);
        return;
      }

      try {
        await cancelRemoteAiJob(pendingJob.jobId, token, messages);
        pendingJobRef.current = null;
        setStarting(false);
        await loadJobs();
      } catch (requestError) {
        setError(
          requestError instanceof Error
            ? requestError.message
            : String(requestError),
        );
      } finally {
        setCancelling(false);
      }
      return;
    }

    try {
      const payload = await cancelRemoteAiJob(runningJob.id, token, messages);

      if (!payload.ok) {
        setError(payload.error ?? messages.remote.errors.commandFailed);
        return;
      }

      setError("");
      setNotice(messages.operations.feedback.cancelled);
      await loadJobs();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : String(requestError),
      );
    } finally {
      setCancelling(false);
    }
  }, [cancelling, loadJobs, messages, runningJob, token]);

  return (
    <section className="remote-card remote-ai-card">
      <h2>{messages.operations.tabAi}</h2>
      <div className="remote-ai-summary">
        <RemoteAiSummaryMetric
          label={messages.operations.aiSeconds}
          value={`${seconds}s`}
        />
        <RemoteAiSummaryMetric
          label={messages.operations.aiCost}
          value={`$${estimatedCost.toFixed(2)}`}
        />
        <RemoteAiSummaryMetric
          label={messages.operations.aiPlayNext}
          value={
            playNext
              ? messages.operations.aiQueueNextOn
              : messages.operations.aiQueueNextOff
          }
        />
        <RemoteAiSummaryMetric
          label={messages.operations.latestAiJob}
          value={latestJobLabel}
        />
      </div>
      <AiBudgetSummaryCard budget={budget} messages={messages} />
      {visibleJob ? (
        <RemoteAiJobCard
          active={Boolean(runningJob && visibleJob.id === runningJob.id)}
          job={visibleJob}
          messages={messages}
        />
      ) : null}
      <label className="remote-field-stack">
        <span>{messages.operations.aiPrompt}</span>
        <textarea
          value={prompt}
          onChange={(event) => setPrompt(event.currentTarget.value)}
        />
      </label>
      <section className="remote-ai-reference-images">
        <div className="remote-card-heading compact">
          <div>
            <h3>{messages.operations.aiReferenceImages}</h3>
            <p>{messages.operations.aiReferenceImagesHint}</p>
          </div>
          <button
            aria-busy={uploadingReferenceImage}
            className="remote-inline-neutral"
            disabled={uploadingReferenceImage}
            type="button"
            onClick={() => referenceFileInputRef.current?.click()}
          >
            {uploadingReferenceImage ? (
              <Loader2 className="spin-icon" size={15} />
            ) : (
              <ImagePlus size={15} />
            )}
            <span>{messages.operations.aiUploadReferenceImage}</span>
          </button>
        </div>
        <input
          ref={referenceFileInputRef}
          accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
          hidden
          type="file"
          onChange={(event) =>
            void uploadReferenceImage(event.currentTarget.files?.[0])
          }
        />
        {referenceImages.length ? (
          <div className="remote-reference-strip">
            {referenceImages.map((image) => (
              <button
                className={
                  selectedReferenceImageIds.includes(image.id) ? "selected" : ""
                }
                key={image.id}
                type="button"
                onClick={() => toggleReferenceImage(image.id)}
              >
                <img alt="" src={referenceImageSrc(image, token)} />
                <span>{image.name}</span>
              </button>
            ))}
          </div>
        ) : null}
      </section>
      <div className="remote-ai-toggle-grid">
        <label className="remote-toggle">
          <input
            checked={includeLiveContext}
            type="checkbox"
            onChange={(event) =>
              setIncludeLiveContext(event.currentTarget.checked)
            }
          />
          <span>{messages.operations.aiUseLiveContext}</span>
        </label>
        <label className="remote-toggle">
          <input
            checked={playNext}
            type="checkbox"
            onChange={(event) => setPlayNext(event.currentTarget.checked)}
          />
          <span>{messages.operations.aiPlayNext}</span>
        </label>
      </div>
      <SongContextFields
        context={songContext}
        messages={messages}
        variant="remote"
        onChange={setSongContext}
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
        variant="remote"
      />
      <details className="remote-ai-settings">
        <summary>
          <span>{messages.operations.aiSettings}</span>
          <em>{messages.operations.aiSettingsHint}</em>
        </summary>
        <div className="remote-ai-grid">
          <RemoteAiSelect
            label={messages.operations.aiStyle}
            options={AI_STYLE_IDS.map((id) => ({
              label: messages.operations.aiStyleOptions[id],
              value: id,
            }))}
            value={aiStyle}
            onChange={setAiStyle}
          />
          <RemoteAiSelect
            label={messages.operations.aiLighting}
            options={AI_LIGHTING_IDS.map((id) => ({
              label: messages.operations.aiLightingOptions[id],
              value: id,
            }))}
            value={aiLighting}
            onChange={setAiLighting}
          />
          <RemoteAiSelect
            label={messages.operations.aiCamera}
            options={AI_CAMERA_IDS.map((id) => ({
              label: messages.operations.aiCameraOptions[id],
              value: id,
            }))}
            value={aiCamera}
            onChange={setAiCamera}
          />
          <label className="remote-field-stack">
            <span>{messages.operations.aiSeconds}</span>
            <input
              max="10"
              min="3"
              type="number"
              value={seconds}
              onChange={(event) =>
                setSeconds(Number(event.currentTarget.value))
              }
            />
          </label>
        </div>
      </details>
      <label className="remote-toggle remote-cost-confirm">
        <input
          checked={costConfirmed}
          disabled={running}
          type="checkbox"
          onChange={(event) => setCostConfirmed(event.currentTarget.checked)}
        />
        <span>
          {formatRemoteText(messages.operations.remoteAiCostConfirm, {
            cost: `$${estimatedCost.toFixed(2)}`,
          })}
        </span>
      </label>
      {notice ? <p className="remote-ai-note">{notice}</p> : null}
      {error ? <p className="remote-error">{error}</p> : null}
      <div className="remote-action-grid">
        <RemoteAiButton
          disabled={running || !costConfirmed}
          icon={
            running ? (
              <Loader2 className="spin-icon" size={18} />
            ) : (
              <Sparkles size={18} />
            )
          }
          label={
            running
              ? messages.operations.aiGenerating
              : messages.operations.aiGenerate
          }
          primary
          onClick={() => void startJob(false)}
        />
        <RemoteAiButton
          disabled={running}
          icon={<Bot size={18} />}
          label={messages.operations.aiMock}
          onClick={() => void startJob(true)}
        />
        {running ? (
          <RemoteAiButton
            danger
            busy={cancelling}
            disabled={cancelling}
            icon={
              cancelling ? (
                <Loader2 className="spin-icon" size={18} />
              ) : (
                <XCircle size={18} />
              )
            }
            label={
              cancelling
                ? messages.operations.cancelRunPending
                : messages.operations.cancelRun
            }
            onClick={() => void cancelJob()}
          />
        ) : null}
      </div>
    </section>
  );
}

function RemoteAiSummaryMetric({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <span>
      <em>{label}</em>
      <strong>{value}</strong>
    </span>
  );
}

export function RemoteAiJobCard({
  active,
  job,
  messages,
}: {
  active: boolean;
  job: AiVideoJobStatus;
  messages: Messages;
}) {
  const title = job.title ?? messages.operations.aiGenerate;
  const statusLabel = messages.operations.status[job.status];

  return (
    <article className={remoteAiJobCardClass(job.status, active)}>
      <div className="remote-ai-job-main">
        <span>
          {active ? <Loader2 className="spin-icon" size={15} /> : null}
          {messages.operations.latestAiJob}
        </span>
        <strong>{title}</strong>
        <em>{statusLabel}</em>
      </div>
      <div className="remote-ai-job-meta">
        <span>
          <em>{messages.operations.aiSeconds}</em>
          <strong>{job.seconds}s</strong>
        </span>
        <span>
          <em>{messages.operations.aiCost}</em>
          <strong>${job.estimatedCostUsd.toFixed(2)}</strong>
        </span>
        <span>
          <em>{messages.operations.aiPlayNext}</em>
          <strong>
            {job.playNext
              ? messages.operations.aiQueueNextOn
              : messages.operations.aiQueueNextOff}
          </strong>
        </span>
      </div>
      {job.error ? <p className="remote-error">{job.error}</p> : null}
    </article>
  );
}

function RemoteAiSelect<TValue extends string>({
  label,
  onChange,
  options,
  value,
}: {
  label: string;
  onChange: (value: TValue) => void;
  options: Array<{ label: string; value: TValue }>;
  value: TValue;
}) {
  return (
    <label className="remote-field-stack">
      <span>{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.currentTarget.value as TValue)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function RemoteAiButton({
  busy,
  disabled,
  danger,
  icon,
  label,
  onClick,
  primary,
}: {
  busy?: boolean;
  disabled: boolean;
  danger?: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <button
      aria-busy={busy}
      className={remoteAiButtonClass({ busy, danger, primary })}
      disabled={disabled}
      type="button"
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function remoteAiButtonClass({
  busy,
  danger,
  primary,
}: {
  busy?: boolean;
  danger?: boolean;
  primary?: boolean;
}): string {
  return [
    primary ? "primary" : "",
    danger ? "danger" : "",
    busy ? "cancelling" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function remoteAiJobCardClass(
  status: AiVideoJobStatus["status"],
  active: boolean,
): string {
  return ["remote-ai-job-card", active ? "active" : "", status]
    .filter(Boolean)
    .join(" ");
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

async function cancelRemoteAiJob(
  jobId: string,
  token: string,
  messages: Messages,
): Promise<{ error?: string; ok?: boolean }> {
  return fetchRemoteAiJson<{ error?: string; ok?: boolean }>(
    `/api/ai-video/jobs/${jobId}/cancel?token=${encodeURIComponent(token)}`,
    messages,
    { method: "POST" },
  );
}

function formatRemoteText(
  template: string,
  values: Record<string, string | number>,
): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

function remoteAiStartedNotice(
  messages: Messages,
  job: AiVideoJobStatus,
  mock: boolean,
): string {
  const detail = formatRemoteText(
    mock
      ? messages.operations.feedback.aiStartedFreeDetail
      : messages.operations.feedback.aiStartedDetail,
    {
      cost: job.estimatedCostUsd.toFixed(2),
      seconds: job.seconds,
    },
  );
  const title = mock
    ? messages.operations.feedback.aiMockStarted
    : messages.operations.feedback.aiStarted;

  return `${title}: ${detail}`;
}

function remoteAiCompletedNotice(
  messages: Messages,
  job: AiVideoJobStatus,
): string {
  const detail = formatRemoteText(
    messages.operations.feedback.aiCompletedDetail,
    {
      seconds: job.seconds,
      title: job.title ?? messages.operations.aiGenerate,
    },
  );

  return `${messages.operations.feedback.aiCompleted}: ${detail}`;
}

const fallbackBeatClockState: BeatClockState = {
  mode: "idle",
  status: "idle",
  bpm: null,
  confidence: 0,
  phase: 0,
  beatIndex: 0,
  lastBeatAtMs: null,
  locked: false,
  lockBpm: null,
  tapBpm: null,
  visualOffsetMs: 0,
  energy: 0,
  bands: { low: 0, mid: 0, high: 0 },
  onset: false,
  message: "",
};
