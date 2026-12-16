import fs from "node:fs";
import path from "node:path";
import type { AiVideoJobStatus } from "./aiVideoJobs";
import type { AiReferenceImageFile } from "./aiReferenceImages";

type RestVideoOutput = {
  data?: string;
  uri?: string;
};

const GOOGLE_API_ROOT = "https://generativelanguage.googleapis.com/v1beta";
const GOOGLE_FILE_POLL_INTERVAL_MS = 5000;
const GOOGLE_FILE_POLL_TIMEOUT_MS = 180000;
const GOOGLE_SAFE_FETCH_RETRIES = 2;
const GOOGLE_RETRY_DELAY_MS = 1500;

export async function renderGoogleVideo(
  runtimeRoot: string,
  job: AiVideoJobStatus,
  signal: AbortSignal,
  referenceImages: AiReferenceImageFile[] = [],
): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }

  throwIfAborted(signal);
  const response = await googleFetch(
    `${GOOGLE_API_ROOT}/interactions?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: job.model,
        input: await googleVideoInput(job, referenceImages),
        response_format: {
          type: "video",
          aspect_ratio: job.aspectRatio,
          duration: `${job.seconds}s`,
          delivery: "uri",
        },
        generation_config: {
          video_config: {
            task: googleVideoTask(referenceImages),
          },
        },
        background: false,
        store: true,
        stream: false,
      }),
    },
    {
      retries: 0,
      stage: "generation request",
    },
  );

  if (!response.ok) {
    throw new Error(
      `Google AI video request failed with ${response.status}: ` +
        (await googleErrorMessage(response)),
    );
  }

  const payload = (await response.json()) as Record<string, unknown>;
  throwIfAborted(signal);
  const videoOutput = extractRestVideoOutput(payload);
  const interactionId = googleInteractionId(payload);
  const fileId = videoOutput?.uri ? googleFileIdFromUri(videoOutput.uri) : null;
  const outputPath = googleAiOutputPath(runtimeRoot, job.id);

  try {
    if (!videoOutput) {
      throw new Error("Google AI response did not contain MP4 video data.");
    }

    await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });

    if (videoOutput.data) {
      await fs.promises.writeFile(
        outputPath,
        Buffer.from(videoOutput.data, "base64"),
        { mode: 0o600 },
      );
      return outputPath;
    }

    if (videoOutput.uri) {
      await downloadGoogleVideoOutput(
        videoOutput.uri,
        apiKey,
        outputPath,
        signal,
      );
      return outputPath;
    }

    throw new Error("Google AI response did not contain MP4 video data.");
  } finally {
    await deleteStoredGoogleArtifacts({ apiKey, fileId, interactionId });
  }
}

async function googleVideoInput(
  job: AiVideoJobStatus,
  referenceImages: AiReferenceImageFile[],
): Promise<unknown> {
  const prompt = googleVideoPrompt(job, referenceImages);

  if (!referenceImages.length) {
    return prompt;
  }

  return [
    { type: "text", text: prompt },
    ...(await Promise.all(referenceImages.map(googleReferenceImagePart))),
  ];
}

function googleVideoPrompt(
  job: AiVideoJobStatus,
  referenceImages: AiReferenceImageFile[],
): string {
  return [
    `Create a ${job.seconds} second VJ clip for a private music visual set.`,
    job.prompt,
    referenceImages.length
      ? "Use the provided reference photo(s) as visual identity guidance. " +
        "Respect recognizable people and keep the result event-safe."
      : "",
    "Use real-looking motion, people or environments where appropriate, " +
      "and continuous camera movement without static scenes.",
    "Avoid still images, slideshows, text overlays, logos, " +
      "watermarks, and stock-photo looks.",
    googleRhythmDirection(job),
    "Keep it loopable, musically paced, and suitable for soft crossfades.",
  ]
    .filter(Boolean)
    .join(" ");
}

function googleRhythmDirection(job: AiVideoJobStatus): string {
  const bpm = job.trackContext?.bpm;

  if (typeof bpm !== "number" || !Number.isFinite(bpm) || bpm <= 0) {
    return "Use a clearly readable, steady 4/4 visual rhythm.";
  }

  const roundedBpm = Math.round(bpm);
  const beatSeconds = (60 / roundedBpm).toFixed(3);

  return [
    `Synchronize visible motion to ${roundedBpm} BPM in steady 4/4`,
    `(one beat every ${beatSeconds} seconds).`,
    "Put body accents, camera pushes, cuts, and light pulses on beats,",
    "with a stronger visual downbeat every four beats.",
  ].join(" ");
}

async function googleReferenceImagePart(
  image: AiReferenceImageFile,
): Promise<Record<string, string>> {
  const data = await fs.promises.readFile(image.filePath, "base64");
  return {
    type: "image",
    mime_type: image.mimeType,
    data,
  };
}

function googleVideoTask(
  referenceImages: AiReferenceImageFile[],
): "text_to_video" | "image_to_video" | "reference_to_video" {
  if (referenceImages.length > 1) {
    return "reference_to_video";
  }

  return referenceImages.length === 1 ? "image_to_video" : "text_to_video";
}

async function downloadGoogleVideoOutput(
  uri: string,
  apiKey: string,
  outputPath: string,
  signal: AbortSignal,
): Promise<void> {
  const fileId = googleFileIdFromUri(uri);

  if (fileId) {
    await waitForGoogleFile(fileId, apiKey, signal);
  }

  const response = await googleFetch(
    googleDownloadUrl(uri, fileId, apiKey),
    {
      signal,
      headers: { "x-goog-api-key": apiKey },
    },
    {
      retries: GOOGLE_SAFE_FETCH_RETRIES,
      stage: "video download",
    },
  );

  if (!response.ok) {
    throw new Error(
      `Google AI video download failed with ${response.status}: ` +
        (await googleErrorMessage(response)),
    );
  }

  const buffer = Buffer.from(await response.arrayBuffer());

  if (!buffer.length) {
    throw new Error("Google AI video download returned an empty file.");
  }

  await fs.promises.writeFile(outputPath, buffer, { mode: 0o600 });
}

async function waitForGoogleFile(
  fileId: string,
  apiKey: string,
  signal: AbortSignal,
): Promise<void> {
  const deadline = Date.now() + GOOGLE_FILE_POLL_TIMEOUT_MS;

  while (Date.now() < deadline) {
    throwIfAborted(signal);
    const response = await googleFetch(
      `${GOOGLE_API_ROOT}/files/${encodeURIComponent(fileId)}?key=` +
        encodeURIComponent(apiKey),
      { headers: { "x-goog-api-key": apiKey }, signal },
      {
        retries: GOOGLE_SAFE_FETCH_RETRIES,
        stage: "file status poll",
      },
    );

    if (response.ok) {
      const payload = (await response.json()) as Record<string, unknown>;
      const state = googleFileState(payload);

      if (state === "ACTIVE") {
        return;
      }

      if (state === "FAILED") {
        throw new Error("Google AI generated file failed processing.");
      }
    }

    await delay(GOOGLE_FILE_POLL_INTERVAL_MS, signal);
  }

  throw new Error("Google AI generated file did not become ready in time.");
}

async function googleFetch(
  url: string,
  init: RequestInit,
  options: { retries: number; stage: string },
): Promise<Response> {
  const signal = init.signal instanceof AbortSignal ? init.signal : undefined;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= options.retries; attempt += 1) {
    try {
      const response = await fetch(url, init);

      if (!shouldRetryResponse(response) || attempt >= options.retries) {
        return response;
      }

      await drainResponse(response);
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }

      lastError = error;

      if (attempt >= options.retries) {
        throw googleNetworkError(options.stage, error);
      }
    }

    await delay(GOOGLE_RETRY_DELAY_MS * (attempt + 1), signal);
  }

  throw googleNetworkError(options.stage, lastError);
}

function shouldRetryResponse(response: Response): boolean {
  return response.status === 429 || response.status >= 500;
}

async function drainResponse(response: Response): Promise<void> {
  try {
    await response.arrayBuffer();
  } catch {
    // Ignore cleanup errors before retrying the request.
  }
}

function googleNetworkError(stage: string, error: unknown): Error {
  const cause = error instanceof Error ? error.message : String(error);
  return new Error(
    `Google AI ${stage} connection failed. ` +
      "The provider request may still have reached Google; " +
      "the app did not receive a usable response. " +
      `Cause: ${cause || "network failure"}`,
  );
}

function googleDownloadUrl(
  uri: string,
  fileId: string | null,
  apiKey: string,
): string {
  if (fileId) {
    return (
      `${GOOGLE_API_ROOT}/files/${encodeURIComponent(fileId)}:download` +
      `?alt=media&key=${encodeURIComponent(apiKey)}`
    );
  }

  const url = new URL(uri);

  if (url.hostname.endsWith("googleapis.com")) {
    url.searchParams.set("key", apiKey);
  }

  return url.toString();
}

function googleFileIdFromUri(uri: string): string | null {
  const match = uri.trim().match(/(?:^|\/)files\/([^/:?]+)/);
  return match ? match[1] : null;
}

function googleInteractionId(payload: Record<string, unknown>): string | null {
  const value = typeof payload.id === "string" ? payload.id.trim() : "";
  const match = value.match(/(?:^|\/)interactions\/([^/?#]+)/);

  if (match) {
    return match[1];
  }

  return value && !value.includes("/") ? value : null;
}

async function deleteStoredGoogleArtifacts({
  apiKey,
  fileId,
  interactionId,
}: {
  apiKey: string;
  fileId: string | null;
  interactionId: string | null;
}): Promise<void> {
  const failures: string[] = [];

  for (const resource of [
    fileId ? { kind: "file", path: `files/${fileId}` } : null,
    interactionId
      ? { kind: "interaction", path: `interactions/${interactionId}` }
      : null,
  ]) {
    if (!resource) {
      continue;
    }

    try {
      const response = await googleFetch(
        `${GOOGLE_API_ROOT}/${resource.path}?key=${encodeURIComponent(apiKey)}`,
        {
          headers: { "x-goog-api-key": apiKey },
          method: "DELETE",
          signal: AbortSignal.timeout(15_000),
        },
        {
          retries: GOOGLE_SAFE_FETCH_RETRIES,
          stage: `${resource.kind} cleanup`,
        },
      );

      if (!response.ok && response.status !== 404) {
        failures.push(`${resource.kind} cleanup returned ${response.status}`);
      }
    } catch (error) {
      failures.push(
        error instanceof Error
          ? error.message
          : `${resource.kind} cleanup failed`,
      );
    }
  }

  if (failures.length) {
    throw new Error(`Google AI storage cleanup failed: ${failures.join("; ")}`);
  }
}

function googleFileState(payload: Record<string, unknown>): string {
  const state = payload.state;

  if (typeof state === "string") {
    return state;
  }

  if (state && typeof state === "object") {
    const name = (state as { name?: unknown }).name;
    return typeof name === "string" ? name : "";
  }

  return "";
}

async function googleErrorMessage(response: Response): Promise<string> {
  const text = await response.text();

  try {
    const payload = JSON.parse(text) as { error?: { message?: string } };
    return payload.error?.message?.slice(0, 320) || "unknown Google API error";
  } catch {
    return text.trim().slice(0, 320) || "unknown Google API error";
  }
}

function extractRestVideoOutput(
  payload: Record<string, unknown>,
): RestVideoOutput | null {
  const direct = videoOutputFromUnknown(
    payload.output_video ?? payload.outputVideo,
  );

  if (direct) {
    return direct;
  }

  const steps = Array.isArray(payload.steps) ? payload.steps : [];

  for (const step of steps) {
    const content = step && typeof step === "object" ? step["content"] : null;

    if (!Array.isArray(content)) {
      continue;
    }

    for (const item of content) {
      const output = videoOutputFromUnknown(item);

      if (output) {
        return output;
      }
    }
  }

  return null;
}

function videoOutputFromUnknown(value: unknown): RestVideoOutput | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const record = value as Record<string, unknown>;

  if (
    record.type &&
    record.type !== "video" &&
    record.mime_type !== "video/mp4"
  ) {
    return null;
  }

  const data = typeof record.data === "string" ? record.data : undefined;
  const uri = typeof record.uri === "string" ? record.uri : undefined;

  return data || uri ? { data, uri } : null;
}

function googleAiOutputPath(runtimeRoot: string, jobId: string): string {
  return path.join(runtimeRoot, "inbox", "ai-google", jobId, "generated.mp4");
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error("AI video job cancelled.");
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("AI video job cancelled."));
      return;
    }

    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new Error("AI video job cancelled."));
    };
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
