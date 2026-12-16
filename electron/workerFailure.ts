export type WorkerFailureResult = {
  code: number | null;
  signal?: NodeJS.Signals | null;
  stderr: string;
  stdout: string;
};

const MAX_WORKER_ERROR_LENGTH = 1000;
const SECRET_ENV_KEYS = [
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "PEXABAY_API_KEY",
  "PEXELS_API_KEY",
  "PIXABAY_API_KEY",
  "SPOTIFY_ACCESS_TOKEN",
  "SPOTIFY_CLIENT_SECRET",
  "SPOTIFY_REFRESH_TOKEN",
  "VJ_ENGINE_YOUTUBE_COOKIES_FILE",
  "VJ_ENGINE_YOUTUBE_COOKIES_FROM_BROWSER",
  "VJ_ENGINE_YOUTUBE_EXTRACTOR_ARGS",
  "VJ_ENGINE_YOUTUBE_VISITOR_DATA",
];

export function workerFailureMessage(result: WorkerFailureResult): string {
  const status = workerExitStatus(result);
  const detail = sanitizeWorkerFailureDetail(result.stderr || result.stdout);

  return detail
    ? `Worker command exited with ${status}: ${detail}`
    : `Worker command exited with ${status}.`;
}

export function sanitizeWorkerFailureDetail(value: unknown): string {
  let detail = String(value ?? "").trim();

  for (const key of SECRET_ENV_KEYS) {
    const secret = process.env[key];

    if (secret && secret.length >= 3) {
      detail = detail.replaceAll(secret, "[secret]");
    }
  }

  return detail
    .replace(/(authorization\s*[:=]\s*(?:bearer\s+)?)[^\s,;]+/giu, "$1[secret]")
    .replace(
      /([?&](?:access_token|api[_-]?key|apikey|client_secret|key|refresh_token|token)=)[^&\s"']+/giu,
      "$1[secret]",
    )
    .replace(
      /(\b(?:access_token|api[_-]?key|apikey|client_secret|refresh_token|token)\b\s*[:=]\s*["']?)[^\s,"'}&]+/giu,
      "$1[secret]",
    )
    .replace(/\s+/gu, " ")
    .slice(0, MAX_WORKER_ERROR_LENGTH);
}

function workerExitStatus(result: WorkerFailureResult): string {
  const parts: string[] = [];

  if (result.code !== null && Number.isFinite(result.code)) {
    parts.push(`code ${result.code}`);
  }

  if (result.signal) {
    parts.push(`signal ${result.signal}`);
  }

  return parts.length > 0 ? parts.join(" and ") : "unknown exit status";
}
