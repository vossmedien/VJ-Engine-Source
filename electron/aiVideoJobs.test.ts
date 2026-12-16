import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiVideoJobs, type AiVideoJobStatus } from "./aiVideoJobs";
import { aiVideoJobStorePath } from "./aiVideoJobStore";
import type { WorkerRunResult, WorkerRunner } from "./workerRunner";

describe("AiVideoJobs", () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  afterEach(() => {
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }

    vi.restoreAllMocks();
  });

  it("cancels the local ingest worker after Google output is ready", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          output_video: {
            data: Buffer.from("fake mp4 payload").toString("base64"),
            type: "video",
          },
        }),
      ),
    );
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-cancel-"));
    const worker = new HangingWorker();
    const onAssetReady = vi.fn();
    const manager = new AiVideoJobs({
      runtimeRoot,
      worker: worker as unknown as WorkerRunner,
      onAssetReady,
    });

    try {
      const job = manager.start({
        confirmedCost: true,
        mock: false,
        prompt: "club crowd, moving camera, no still images",
      });

      await waitFor(() => worker.callCount === 1);
      const cancelled = manager.cancel(job.id);

      await waitFor(() => worker.cancelSpy.mock.calls.length === 1);
      expect(cancelled?.status).toBe("cancelled");
      expect(manager.get(job.id)?.status).toBe("cancelled");
      expect(onAssetReady).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("restores completed AI jobs after an app restart", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          output_video: {
            data: Buffer.from("fake mp4 payload").toString("base64"),
            type: "video",
          },
        }),
      ),
    );
    const runtimeRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "vj-ai-persist-"),
    );
    const worker = new ImmediateWorker("asset_persisted");

    try {
      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: worker as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
      });
      const job = manager.start({
        confirmedCost: true,
        mock: false,
        playNext: true,
        prompt: "club crowd, moving camera, no still images",
      });

      await waitFor(() => manager.get(job.id)?.status === "completed");

      const restored = new AiVideoJobs({
        runtimeRoot,
        worker: new ImmediateWorker("unused") as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
      });
      const restoredJob = restored.get(job.id);
      const storeText = fs.readFileSync(
        aiVideoJobStorePath(runtimeRoot),
        "utf8",
      );

      expect(restoredJob?.status).toBe("completed");
      expect(restoredJob?.assetId).toBe("asset_persisted");
      expect(restoredJob?.playNext).toBe(true);
      expect(storeText).not.toContain("test-gemini-key");
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("exposes ready AI asset ids on event-mode runs", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            output_video: {
              data: Buffer.from("fake event mp4").toString("base64"),
              type: "video",
            },
          }),
        ),
    );
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-assets-"));

    try {
      const onAssetReady = vi.fn();
      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: new ImmediateWorker(
          "asset_event_ready",
        ) as unknown as WorkerRunner,
        onAssetReady,
      });
      const run = manager.startEventRun({
        confirmedCost: true,
        mock: false,
        playNext: true,
        presetIds: ["club"],
        targetCount: 1,
        trackContext: { title: "Track Asset Context" },
      });

      await waitFor(() => manager.getEventRun(run.id)?.status === "completed");

      expect(manager.getEventRun(run.id)?.assetIds).toEqual([
        "asset_event_ready",
      ]);
      expect(onAssetReady).toHaveBeenCalledWith("asset_event_ready", true);
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("completes event-mode runs with partial assets after one job fails", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            output_video: {
              data: Buffer.from("fake event mp4").toString("base64"),
              type: "video",
            },
          }),
        ),
    );
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-mixed-"));

    try {
      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: new SequenceWorker([
          readyWorkerResult("asset_event_a"),
          errorWorkerResult("database is locked"),
          readyWorkerResult("asset_event_b"),
        ]) as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
      });
      const run = manager.startEventRun({
        confirmedCost: true,
        mock: false,
        presetIds: ["party", "techno", "crowd"],
        targetCount: 3,
      });

      await waitFor(() => manager.getEventRun(run.id)?.status !== "running");

      const completed = manager.getEventRun(run.id);
      expect(completed?.status).toBe("completed");
      expect([...(completed?.assetIds ?? [])].sort()).toEqual([
        "asset_event_a",
        "asset_event_b",
      ]);
      expect(completed?.error).toContain("database is locked");
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("serializes event-mode ingests to avoid parallel sqlite writes", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            output_video: {
              data: Buffer.from("fake event mp4").toString("base64"),
              type: "video",
            },
          }),
        ),
    );
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-queue-"));
    const worker = new MeasuringWorker();

    try {
      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: worker as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
      });
      const run = manager.startEventRun({
        confirmedCost: true,
        mock: false,
        presetIds: ["party", "techno", "crowd"],
        targetCount: 3,
      });

      await waitFor(() => manager.getEventRun(run.id)?.status === "completed");

      expect(worker.callCount).toBe(3);
      expect(worker.maxActive).toBe(1);
      expect(manager.getEventRun(run.id)?.assetIds).toHaveLength(3);
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("marks stored running jobs as interrupted on restart", () => {
    const runtimeRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "vj-ai-recover-"),
    );
    const job = fakeStoredJob("running");

    try {
      fs.writeFileSync(
        aiVideoJobStorePath(runtimeRoot),
        JSON.stringify({
          version: 1,
          eventRuns: [],
          jobs: [job],
        }),
      );

      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: new ImmediateWorker("unused") as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
      });
      const restoredJob = manager.get(job.id);
      const persisted = JSON.parse(
        fs.readFileSync(aiVideoJobStorePath(runtimeRoot), "utf8"),
      ) as { jobs: AiVideoJobStatus[] };

      expect(restoredJob?.status).toBe("error");
      expect(restoredJob?.error).toContain("restart");
      expect(persisted.jobs[0]?.status).toBe("error");
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("blocks paid jobs after restoring spent session budget", () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-budget-"));
    const completedJobs = Array.from({ length: 13 }, (_, index) =>
      fakeStoredJob("completed", {
        assetId: `asset_budget_${index}`,
        id: `aivideo_budget_${index}`,
      }),
    );

    try {
      fs.writeFileSync(
        aiVideoJobStorePath(runtimeRoot),
        JSON.stringify({
          version: 1,
          eventRuns: [],
          jobs: completedJobs,
        }),
      );

      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: new ImmediateWorker("unused") as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
      });
      const nextJob = manager.start({
        confirmedCost: true,
        mock: false,
        prompt: "another paid clip should exceed the restored session budget",
        seconds: 3,
      });

      expect(manager.budgetSummary().completedPaidUsd).toBe(10.4);
      expect(manager.budgetSummary().remainingSessionUsd).toBe(0);
      expect(nextJob.status).toBe("error");
      expect(nextJob.error).toContain("session budget");
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("blocks autopilot refills after a provider spend-cap error", () => {
    const runtimeRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "vj-ai-spend-cap-"),
    );

    try {
      fs.writeFileSync(
        aiVideoJobStorePath(runtimeRoot),
        JSON.stringify({
          version: 1,
          eventRuns: [],
          jobs: [
            fakeStoredJob("error", {
              error:
                "Google AI video request failed with 429: monthly spending cap exceeded.",
            }),
          ],
        }),
      );

      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: new ImmediateWorker("unused") as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
      });

      expect(manager.hasProviderSpendCapBlock()).toBe(true);
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("keeps lyrics summaries as explicit event-mode track context", () => {
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-lyrics-"));

    try {
      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: new ImmediateWorker("asset_lyrics") as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
      });
      const run = manager.startEventRun({
        mock: true,
        presetIds: ["club"],
        targetCount: 1,
        trackContext: {
          bpm: 132,
          contextSource: "lyrics-summary",
          genre: "Techno",
          lyricsSummary:
            "tense verses about a crowded night and a euphoric release",
        },
      });
      const job = manager.get(run.jobIds[0] ?? "");

      expect(run.trackContext.contextSource).toBe("lyrics-summary");
      expect(run.prompts[0]?.prompt).toContain("Song/Lyrics summary");
      expect(run.prompts[0]?.prompt).toContain("do not quote lyrics");
      expect(job?.trackContext?.contextSource).toBe("lyrics-summary");
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("labels web summaries separately in event-mode prompts", () => {
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-web-"));

    try {
      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: new ImmediateWorker("asset_web") as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
      });
      const run = manager.startEventRun({
        mock: true,
        presetIds: ["club"],
        targetCount: 1,
        trackContext: {
          contextSource: "web-summary",
          lyricsSummary: "press notes describe a cold warehouse crowd",
        },
      });
      const job = manager.get(run.jobIds[0] ?? "");

      expect(run.trackContext.contextSource).toBe("web-summary");
      expect(run.prompts[0]?.prompt).toContain("Web/metadata summary");
      expect(run.prompts[0]?.prompt).toContain("do not quote lyrics");
      expect(job?.trackContext?.contextSource).toBe("web-summary");
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("uses metadata summaries in event-mode prompts without lyrics framing", () => {
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-meta-"));

    try {
      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: new ImmediateWorker("asset_meta") as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
      });
      const run = manager.startEventRun({
        mock: true,
        presetIds: ["club"],
        targetCount: 1,
        trackContext: {
          bpm: 132,
          contextSource: "metadata",
          contextSummary: "dark techno, steady dancefloor pulse",
          genre: "Dark Techno",
          title: "Tunnel",
        },
      });
      const job = manager.get(run.jobIds[0] ?? "");

      expect(run.trackContext.contextSummary).toContain("steady dancefloor");
      expect(run.prompts[0]?.prompt).toContain("Metadata summary");
      expect(run.prompts[0]?.prompt).toContain("steady dancefloor pulse");
      expect(job?.trackContext?.contextSource).toBe("metadata");
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("adds rhythm-aware and motif-specific event prompt directions", () => {
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-prompt-"));

    try {
      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: new ImmediateWorker("asset_prompt") as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
      });
      const run = manager.startEventRun({
        mock: true,
        note: "a yellow unicorn plush toy is passed through the crowd",
        presetIds: ["club"],
        targetCount: 1,
        trackContext: {
          bpm: 133,
          contextSource: "metadata",
          contextSummary: "sweaty industrial warehouse crowd",
          genre: "Industrial Techno",
          title: "Coming In Heavy",
        },
      });
      const prompt = run.prompts[0]?.prompt ?? "";

      expect(prompt).toContain("rhythm-aware");
      expect(prompt).toContain("around 133 BPM");
      expect(prompt).toContain("raw warehouse or concrete club");
      expect(prompt).toContain("fleeting prop passed through the crowd");
      expect(prompt).toContain("Shot plan:");
      expect(prompt).toContain("Do not rely on camera shake only");
      expect(prompt).toContain("Avoid frozen frames");
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("rotates autopilot motif notes across event prompts", () => {
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-notes-"));

    try {
      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: new ImmediateWorker("asset_notes") as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
      });
      const run = manager.startEventRun({
        mock: true,
        notes: [
          "Main theme: club. Specific motif: red balloon in the crowd",
          "Main theme: club. Specific motif: yellow plush toy on hands",
        ],
        presetIds: ["club"],
        targetCount: 2,
        trackContext: {
          bpm: 128,
          genre: "Techno",
          title: "Night Pulse",
        },
      });

      expect(run.prompts[0]?.prompt).toContain("red balloon");
      expect(run.prompts[0]?.prompt).not.toContain("yellow plush toy");
      expect(run.prompts[1]?.prompt).toContain("yellow plush toy");
      expect(run.prompts[1]?.prompt).not.toContain("red balloon");
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("passes motif-specific reference images to event jobs", () => {
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-refs-"));

    try {
      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: new ImmediateWorker("asset_refs") as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
        resolveReferenceImages: (ids) =>
          Array.isArray(ids)
            ? ids.map((id) => fakeReferenceImage(String(id), runtimeRoot))
            : [],
      });
      const run = manager.startEventRun({
        mock: true,
        notes: [
          {
            note: "Main theme: club. Specific motif: friend in the crowd",
            referenceImageIds: ["airef_friend"],
          },
          {
            note: "Main theme: club. Specific motif: red balloon",
            referenceImageIds: ["airef_balloon"],
          },
        ],
        presetIds: ["club"],
        referenceImageConsentConfirmed: true,
        targetCount: 2,
      });
      const firstJob = manager.get(run.jobIds[0] ?? "");
      const secondJob = manager.get(run.jobIds[1] ?? "");

      expect(run.prompts[0]?.referenceImageIds).toEqual(["airef_friend"]);
      expect(run.prompts[1]?.referenceImageIds).toEqual(["airef_balloon"]);
      expect(firstJob?.referenceImageIds).toEqual(["airef_friend"]);
      expect(firstJob?.referenceImageConsentConfirmed).toBe(true);
      expect(secondJob?.referenceImageIds).toEqual(["airef_balloon"]);
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("requires explicit consent before using reference images", () => {
    const runtimeRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "vj-ai-ref-consent-"),
    );

    try {
      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: new ImmediateWorker("asset_ref") as unknown as WorkerRunner,
        onAssetReady: vi.fn(),
        resolveReferenceImages: (ids) =>
          Array.isArray(ids)
            ? ids.map((id) => fakeReferenceImage(String(id), runtimeRoot))
            : [],
      });
      const job = manager.start({
        confirmedCost: true,
        mock: true,
        prompt: "club crowd with reference",
        referenceImageIds: ["airef_friend"],
      });
      const run = manager.startEventRun({
        mock: true,
        notes: [
          {
            note: "Main theme: club. Specific motif: friend in the crowd",
            referenceImageIds: ["airef_friend"],
          },
        ],
        presetIds: ["club"],
        targetCount: 1,
      });

      expect(job.status).toBe("error");
      expect(job.error).toContain("Reference image consent");
      expect(manager.get(job.id)).toBeNull();
      expect(run.status).toBe("error");
      expect(run.error).toContain("Reference image consent");
      expect(run.jobIds).toEqual([]);
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });
});

class HangingWorker {
  readonly cancelSpy = vi.fn();
  callCount = 0;
  private reject: ((error: Error) => void) | null = null;

  runCancellable(): { cancel: () => void; promise: Promise<WorkerRunResult> } {
    this.callCount += 1;
    const promise = new Promise<WorkerRunResult>((_resolve, reject) => {
      this.reject = reject;
    });

    return {
      cancel: () => {
        this.cancelSpy();
        this.reject?.(new Error("Worker command cancelled."));
      },
      promise,
    };
  }
}

class ImmediateWorker {
  constructor(
    private readonly assetId: string,
    private readonly extraResult: Record<string, unknown> = {},
  ) {}

  runCancellable(): { cancel: () => void; promise: Promise<WorkerRunResult> } {
    return {
      cancel: vi.fn(),
      promise: Promise.resolve({
        code: 0,
        stderr: "",
        stdout: JSON.stringify([
          { asset_id: this.assetId, status: "ready", ...this.extraResult },
        ]),
      }),
    };
  }
}

class SequenceWorker {
  private index = 0;

  constructor(private readonly results: WorkerRunResult[]) {}

  runCancellable(): { cancel: () => void; promise: Promise<WorkerRunResult> } {
    const result = this.results[this.index] ?? this.results.at(-1);
    this.index += 1;

    return {
      cancel: vi.fn(),
      promise: Promise.resolve(result ?? readyWorkerResult("asset_fallback")),
    };
  }
}

class MeasuringWorker {
  active = 0;
  callCount = 0;
  maxActive = 0;

  runCancellable(): { cancel: () => void; promise: Promise<WorkerRunResult> } {
    this.callCount += 1;
    const assetId = `asset_serial_${this.callCount}`;

    return {
      cancel: vi.fn(),
      promise: this.run(assetId),
    };
  }

  private async run(assetId: string): Promise<WorkerRunResult> {
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);

    try {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return readyWorkerResult(assetId);
    } finally {
      this.active -= 1;
    }
  }
}

function fakeStoredJob(
  status: AiVideoJobStatus["status"],
  overrides: Partial<AiVideoJobStatus> = {},
): AiVideoJobStatus {
  return {
    aspectRatio: "16:9",
    createdAt: "2026-07-04T12:00:00.000Z",
    estimatedCostUsd: 0.8,
    id: "aivideo_stored",
    mock: false,
    model: "gemini-omni-flash-preview",
    playNext: false,
    prompt: "club crowd, moving camera, no still images",
    providerId: "ai-google",
    seconds: 8,
    source: "manual",
    status,
    title: "AI stored test",
    ...overrides,
  };
}

function fakeReferenceImage(id: string, runtimeRoot: string) {
  return {
    id,
    name: `${id}.png`,
    mimeType: "image/png" as const,
    sizeBytes: 12,
    src: `/api/ai-video/reference-images/${id}/file`,
    createdAt: "2026-07-04T10:00:00.000Z",
    filePath: path.join(runtimeRoot, `${id}.png`),
  };
}

function readyWorkerResult(assetId: string): WorkerRunResult {
  return {
    code: 0,
    stderr: "",
    stdout: JSON.stringify([{ asset_id: assetId, status: "ready" }]),
  };
}

function errorWorkerResult(message: string): WorkerRunResult {
  return {
    code: 1,
    stderr: message,
    stdout: "",
  };
}

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;

  while (Date.now() < deadline) {
    if (condition()) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  throw new Error("Timed out waiting for condition.");
}
