import crypto from "node:crypto";
import fs from "node:fs";
import {
  readAiVideoJobStore,
  recoverAiVideoJobStore,
  writeAiVideoJobStore,
} from "./aiVideoJobStore";
import {
  AI_VIDEO_MAX_JOB_COST_USD,
  AI_VIDEO_MAX_SESSION_COST_USD,
  estimateAiVideoCostUsd,
  providerBlockReasonFromError,
  summarizeAiVideoBudget,
  type AiVideoBudgetSummary,
} from "./aiVideoBudget";
import { hydrateEventRunStatus } from "./aiVideoEventRuns";
import type {
  AiVideoJobRequest,
  AiVideoJobStatus,
  EventModeRunRequest,
  EventModeRunStatus,
} from "./aiVideoJobContracts";
export type {
  AiVideoJobRequest,
  AiVideoJobSource,
  AiVideoJobStatus,
  AiVideoTrackContext,
  EventModePresetId,
  EventModeRunRequest,
  EventModeRunStatus,
} from "./aiVideoJobContracts";
import {
  auditAiVideoJobQuality,
  clampSeconds,
  clampTargetCount,
  cleanOptionalText,
  cleanPrompt,
  normalizeNotes,
  normalizePresetIds,
  normalizeTrackContext,
  parseWorkerJson,
  publicReferenceImage,
  renderMockVideo,
  roundUsd,
  sourceMetadataForJob,
  throwIfAborted,
  titleFromPrompt,
} from "./aiVideoJobSupport";
import { mergeAssetProviderMetadata } from "./assetSourceMetadata";
import { buildEventPromptPlans, eventPresetSequence } from "./eventModePrompts";
import { renderGoogleVideo } from "./googleAiVideo";
import type { AiReferenceImageFile } from "./aiReferenceImages";
import type { WorkerRunner } from "./workerRunner";

const DEFAULT_MODEL = "gemini-omni-flash-preview";

export class AiVideoJobs {
  private readonly runtimeRoot: string;
  private readonly worker: WorkerRunner;
  private readonly onAssetReady: (assetId: string, playNext: boolean) => void;
  private readonly resolveReferenceImages: (
    ids: unknown,
  ) => AiReferenceImageFile[];
  private readonly jobs = new Map<string, AiVideoJobStatus>();
  private readonly eventRuns = new Map<string, EventModeRunStatus>();
  private readonly activeJobs = new Map<string, AbortController>();
  private ingestQueue: Promise<unknown> = Promise.resolve();

  constructor(options: {
    runtimeRoot: string;
    worker: WorkerRunner;
    onAssetReady: (assetId: string, playNext: boolean) => void;
    resolveReferenceImages?: (ids: unknown) => AiReferenceImageFile[];
  }) {
    this.runtimeRoot = options.runtimeRoot;
    this.worker = options.worker;
    this.onAssetReady = options.onAssetReady;
    this.resolveReferenceImages = options.resolveReferenceImages ?? (() => []);
    const recovered = recoverAiVideoJobStore(
      readAiVideoJobStore(this.runtimeRoot),
    );
    this.restoreSnapshot(recovered.snapshot);

    if (recovered.changed) {
      this.persist();
    }
  }

  start(request: AiVideoJobRequest): AiVideoJobStatus {
    const prompt = cleanPrompt(request.prompt);
    const seconds = clampSeconds(request.seconds);
    const estimatedCostUsd = estimateAiVideoCostUsd(seconds);
    const mock = request.mock || !process.env.GEMINI_API_KEY;
    const title =
      cleanOptionalText(request.title, 160) ?? titleFromPrompt(prompt);
    const referenceImages = this.resolveReferenceImages(
      request.referenceImageIds,
    );
    const job: AiVideoJobStatus = {
      id: `aivideo_${crypto.randomUUID().replaceAll("-", "")}`,
      providerId: "ai-google",
      status: "queued",
      source: request.source ?? "manual",
      prompt,
      model: request.model?.trim() || DEFAULT_MODEL,
      seconds,
      aspectRatio: request.aspectRatio ?? "16:9",
      estimatedCostUsd,
      mock,
      playNext: Boolean(request.playNext),
      eventRunId: cleanOptionalText(request.eventRunId, 96),
      presetId: request.presetId,
      presetLabel: cleanOptionalText(request.presetLabel, 80),
      title,
      trackContext: normalizeTrackContext(request.trackContext),
      referenceImageIds: referenceImages.map((image) => image.id),
      referenceImageConsentConfirmed: referenceImages.length
        ? request.referenceImageConsentConfirmed === true
        : undefined,
      referenceImages: referenceImages.map(publicReferenceImage),
      createdAt: new Date().toISOString(),
    };

    if (
      referenceImages.length &&
      request.referenceImageConsentConfirmed !== true
    ) {
      return {
        ...job,
        status: "error",
        error: "Reference image consent is required.",
      };
    }

    if (!request.confirmedCost) {
      return {
        ...job,
        status: "error",
        error: "Cost confirmation is required.",
      };
    }

    if (!mock && estimatedCostUsd > AI_VIDEO_MAX_JOB_COST_USD) {
      return { ...job, status: "error", error: "AI job exceeds max cost." };
    }

    if (
      !mock &&
      this.budgetSummary().committedOrReservedUsd + estimatedCostUsd >
        AI_VIDEO_MAX_SESSION_COST_USD
    ) {
      return { ...job, status: "error", error: "AI session budget exceeded." };
    }

    this.jobs.set(job.id, job);
    this.persist();
    void this.run(job);
    return job;
  }

  list(): AiVideoJobStatus[] {
    return [...this.jobs.values()].sort((left, right) =>
      right.createdAt.localeCompare(left.createdAt),
    );
  }

  budgetSummary(): AiVideoBudgetSummary {
    return summarizeAiVideoBudget(this.jobs.values());
  }

  hasProviderSpendCapBlock(): boolean {
    return [...this.jobs.values()].some(
      (job) =>
        !job.mock &&
        job.status === "error" &&
        providerBlockReasonFromError(job.error) !== null,
    );
  }

  get(id: string): AiVideoJobStatus | null {
    return this.jobs.get(id) ?? null;
  }

  startEventRun(request: EventModeRunRequest): EventModeRunStatus {
    const seconds = clampSeconds(request.seconds);
    const presetIds = eventPresetSequence(
      normalizePresetIds(request.presetIds),
      clampTargetCount(request.targetCount),
    );
    const trackContext = normalizeTrackContext(request.trackContext);
    const note = cleanOptionalText(request.note, 320);
    const notes = normalizeNotes(request.notes);
    const mock = request.mock !== false || !process.env.GEMINI_API_KEY;
    const playNext = request.playNext === true;
    const estimatedCostUsd = roundUsd(
      presetIds.length * estimateAiVideoCostUsd(seconds),
    );
    const run: EventModeRunStatus = {
      id: `event_${crypto.randomUUID().replaceAll("-", "")}`,
      status: "queued",
      presetIds,
      prompts: buildEventPromptPlans(
        presetIds,
        trackContext,
        note,
        notes,
        seconds,
      ),
      jobIds: [],
      trackContext,
      seconds,
      mock,
      estimatedCostUsd,
      createdAt: new Date().toISOString(),
    };
    const usesReferenceImages = run.prompts.some((plan) =>
      Boolean(plan.referenceImageIds?.length),
    );

    if (
      usesReferenceImages &&
      request.referenceImageConsentConfirmed !== true
    ) {
      const errorRun = {
        ...run,
        status: "error" as const,
        error: "Reference image consent is required.",
      };
      this.eventRuns.set(run.id, errorRun);
      this.persist();
      return errorRun;
    }

    if (!mock && !request.confirmedCost) {
      const errorRun = {
        ...run,
        status: "error" as const,
        error: "Cost confirmation is required.",
      };
      this.eventRuns.set(run.id, errorRun);
      this.persist();
      return errorRun;
    }

    if (
      !mock &&
      this.budgetSummary().committedOrReservedUsd + estimatedCostUsd >
        AI_VIDEO_MAX_SESSION_COST_USD
    ) {
      const errorRun = {
        ...run,
        status: "error" as const,
        error: "AI session budget exceeded.",
      };
      this.eventRuns.set(run.id, errorRun);
      this.persist();
      return errorRun;
    }

    const jobs = run.prompts.map((plan) =>
      this.start({
        prompt: plan.prompt,
        seconds,
        mock,
        confirmedCost: mock || request.confirmedCost,
        playNext,
        source: "event-mode",
        eventRunId: run.id,
        presetId: plan.presetId,
        presetLabel: plan.presetLabel,
        referenceImageConsentConfirmed: usesReferenceImages
          ? request.referenceImageConsentConfirmed === true
          : undefined,
        referenceImageIds: plan.referenceImageIds,
        title: plan.title,
        trackContext,
      }),
    );
    const failedJob = jobs.find((job) => job.status === "error");
    const nextRun = {
      ...run,
      status: failedJob ? ("error" as const) : ("running" as const),
      jobIds: jobs.map((job) => job.id),
      error: failedJob?.error,
    };

    this.eventRuns.set(run.id, nextRun);
    this.persist();
    return this.hydrateEventRun(nextRun);
  }

  listEventRuns(): EventModeRunStatus[] {
    return [...this.eventRuns.values()]
      .map((run) => this.hydrateEventRun(run))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  getEventRun(id: string): EventModeRunStatus | null {
    const run = this.eventRuns.get(id);
    return run ? this.hydrateEventRun(run) : null;
  }

  cancel(id: string): AiVideoJobStatus | null {
    const job = this.jobs.get(id);

    if (!job || job.status === "completed" || job.status === "error") {
      return job ?? null;
    }

    const cancelled = {
      ...job,
      status: "cancelled" as const,
      completedAt: new Date().toISOString(),
    };
    this.jobs.set(id, cancelled);
    this.activeJobs.get(id)?.abort();
    this.persist();
    return cancelled;
  }

  cancelEventRun(id: string): EventModeRunStatus | null {
    const run = this.eventRuns.get(id);

    if (!run || run.status === "completed" || run.status === "error") {
      return run ? this.hydrateEventRun(run) : null;
    }

    for (const jobId of run.jobIds) {
      this.cancel(jobId);
    }

    const cancelled = {
      ...run,
      status: "cancelled" as const,
      completedAt: new Date().toISOString(),
    };
    this.eventRuns.set(id, cancelled);
    this.persist();
    return this.hydrateEventRun(cancelled);
  }

  private async run(job: AiVideoJobStatus): Promise<void> {
    if (this.jobs.get(job.id)?.status === "cancelled") {
      return;
    }

    const abortController = new AbortController();
    let outputPath: string | null = null;
    this.activeJobs.set(job.id, abortController);
    this.jobs.set(job.id, { ...job, status: "running" });
    this.persist();

    try {
      outputPath = job.mock
        ? await renderMockVideo(this.runtimeRoot, job, abortController.signal)
        : await renderGoogleVideo(
            this.runtimeRoot,
            job,
            abortController.signal,
            this.resolveReferenceImages(job.referenceImageIds),
          );

      if (this.jobs.get(job.id)?.status === "cancelled") {
        return;
      }

      const assetId = await this.ingest(
        job,
        outputPath,
        abortController.signal,
      );

      if (this.jobs.get(job.id)?.status === "cancelled") {
        return;
      }

      const completed = {
        ...job,
        status: "completed" as const,
        completedAt: new Date().toISOString(),
        assetId,
      };

      this.jobs.set(job.id, completed);

      this.persist();
      this.onAssetReady(assetId, job.playNext);
    } catch (error) {
      if (this.jobs.get(job.id)?.status === "cancelled") {
        return;
      }

      this.jobs.set(job.id, {
        ...job,
        status: "error",
        completedAt: new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error),
      });
      this.persist();
    } finally {
      this.activeJobs.delete(job.id);

      if (this.jobs.get(job.id)?.status === "cancelled" && outputPath) {
        fs.rmSync(outputPath, { force: true });
      }
    }
  }

  private async ingest(
    job: AiVideoJobStatus,
    outputPath: string,
    signal: AbortSignal,
  ): Promise<string> {
    return this.enqueueIngest(() => this.ingestNow(job, outputPath, signal));
  }

  private async ingestNow(
    job: AiVideoJobStatus,
    outputPath: string,
    signal: AbortSignal,
  ): Promise<string> {
    throwIfAborted(signal);
    const sourceMetadata = sourceMetadataForJob(job);
    const handle = this.worker.runCancellable([
      "ingest",
      outputPath,
      "--data-dir",
      this.runtimeRoot,
      "--provider",
      "ai-google",
      "--source-url",
      `ai-google://${job.id}`,
      "--source-metadata-json",
      JSON.stringify(sourceMetadata),
      "--json",
    ]);
    const cancelIngest = () => handle.cancel();
    signal.addEventListener("abort", cancelIngest, { once: true });

    try {
      const payload = parseWorkerJson<Array<Record<string, unknown>>>(
        await handle.promise,
      );
      throwIfAborted(signal);
      const result = payload[0] ?? {};
      const assetId = String(result.asset_id ?? "");
      const duplicateOf = String(result.duplicate_of ?? "");
      const status = String(result.status ?? "");

      if (!assetId || status === "error") {
        throw new Error(
          String(result.error_message ?? "AI video ingest failed."),
        );
      }

      if (status === "duplicate" && duplicateOf) {
        mergeAssetProviderMetadata({
          assetId: duplicateOf,
          runtimeRoot: this.runtimeRoot,
          sourceMetadata,
        });
        await auditAiVideoJobQuality({
          assetId: duplicateOf,
          job,
          runtimeRoot: this.runtimeRoot,
          signal,
          worker: this.worker,
        });
        return duplicateOf;
      }

      await auditAiVideoJobQuality({
        assetId,
        job,
        runtimeRoot: this.runtimeRoot,
        signal,
        worker: this.worker,
      });
      return assetId;
    } finally {
      signal.removeEventListener("abort", cancelIngest);
    }
  }

  private enqueueIngest<T>(task: () => Promise<T>): Promise<T> {
    const queued = this.ingestQueue.catch(() => undefined).then(task);
    this.ingestQueue = queued.catch(() => undefined);
    return queued;
  }

  private hydrateEventRun(run: EventModeRunStatus): EventModeRunStatus {
    return hydrateEventRunStatus(run, this.jobs);
  }

  private restoreSnapshot(snapshot: {
    eventRuns: EventModeRunStatus[];
    jobs: AiVideoJobStatus[];
  }): void {
    for (const job of snapshot.jobs) {
      this.jobs.set(job.id, job);
    }

    for (const run of snapshot.eventRuns) {
      this.eventRuns.set(run.id, run);
    }
  }

  private persist(): void {
    writeAiVideoJobStore(this.runtimeRoot, {
      eventRuns: [...this.eventRuns.values()].map((run) =>
        this.hydrateEventRun(run),
      ),
      jobs: [...this.jobs.values()],
    });
  }
}
