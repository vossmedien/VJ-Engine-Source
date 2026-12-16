import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ShazamKitProviderStatus } from "./trackSourceContracts";

const helperFileName = "vj-shazamkit-helper";
const defaultBundleId = "de.vossmedien.vjengine";

export type ShazamKitRecognizedTrack = {
  id: string;
  title: string;
  artist?: string;
  genres?: string[];
  webUrl?: string;
  confidence?: number;
  matchOffsetSeconds?: number;
  predictedOffsetSeconds?: number;
};

export type ShazamKitRecognitionResult =
  | { ok: true; track: ShazamKitRecognizedTrack }
  | { ok: false; error: string; status: ShazamKitProviderStatus };

let inferredAppServiceStatus: ShazamKitProviderStatus["appServiceStatus"] =
  "unknown";

export function shazamKitProviderStatus(): ShazamKitProviderStatus {
  const available = process.platform === "darwin";
  const helperInstalled = Boolean(resolveShazamKitHelperPath());
  const appServiceStatus = shazamKitAppServiceStatus();
  const appServiceStatusSource = shazamKitAppServiceStatusSource();
  const appServiceConfigured = appServiceStatus === "configured";
  const canAttemptRecognition =
    available && helperInstalled && !appServiceExplicitlyDisabled();
  const configured =
    available && helperInstalled && appServiceStatus !== "not-configured";

  return {
    id: "shazamkit",
    appServiceConfigured,
    appServiceStatusSource,
    appServiceStatus,
    available,
    canAttemptRecognition,
    bundleId: process.env.SHAZAMKIT_BUNDLE_ID || defaultBundleId,
    configured,
    helperInstalled,
    mode: shazamKitMode(available, helperInstalled),
    note: shazamKitNote(available, helperInstalled, appServiceStatus),
    requiredAppService: "ShazamKit",
  };
}

export async function recognizeShazamKitOnce(
  durationSeconds = 18,
): Promise<ShazamKitRecognitionResult> {
  const status = shazamKitProviderStatus();
  const helperPath = resolveShazamKitHelperPath();

  if (!status.available) {
    return { ok: false, error: "shazamkit_unsupported", status };
  }

  if (!helperPath || !status.helperInstalled) {
    return { ok: false, error: "shazamkit_helper_missing", status };
  }

  if (!status.canAttemptRecognition) {
    return { ok: false, error: "shazamkit_app_service_required", status };
  }

  return runRecognitionHelper(helperPath, durationSeconds, status);
}

export function resolveShazamKitHelperPath(): string | null {
  return (
    shazamKitHelperCandidates().find((candidate) =>
      Boolean(candidate && fs.existsSync(candidate)),
    ) ?? null
  );
}

function runRecognitionHelper(
  helperPath: string,
  durationSeconds: number,
  status: ShazamKitProviderStatus,
): Promise<ShazamKitRecognitionResult> {
  const duration = Math.round(clampDurationSeconds(durationSeconds));

  return new Promise((resolve) => {
    const child = spawn(
      helperPath,
      ["--once", "--duration", String(duration)],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    let sawNoMatch = false;
    let settled = false;
    const timeout = setTimeout(
      () => {
        finish({ ok: false, error: "shazamkit_timeout", status });
        child.kill();
      },
      (duration + 8) * 1000,
    );

    const finish = (result: ShazamKitRecognitionResult) => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timeout);
      resolve(result);
    };

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      const lines = stdout.split(/\r?\n/);
      stdout = lines.pop() ?? "";

      for (const line of lines) {
        const payload = parseJsonLine(line);

        if (payload?.type === "match") {
          const track = recognizedTrackFromPayload(payload);

          if (track) {
            inferredAppServiceStatus = "configured";
            finish({ ok: true, track });
            child.kill();
            return;
          }
        }

        if (payload?.type === "no-match") {
          if (isShazamKitAppServiceError(payload.error)) {
            inferredAppServiceStatus = "not-configured";
            finish({
              ok: false,
              error: "shazamkit_app_service_required",
              status: statusWithAppServiceStatus(status, "not-configured"),
            });
            child.kill();
            return;
          }

          sawNoMatch = true;
        }

        if (payload?.type === "error") {
          if (isShazamKitAppServiceError(payload.message)) {
            inferredAppServiceStatus = "not-configured";
          }
          finish({
            ok: false,
            error: helperPayloadError(payload.message),
            status: isShazamKitAppServiceError(payload.message)
              ? statusWithAppServiceStatus(status, "not-configured")
              : status,
          });
          child.kill();
          return;
        }
      }
    });

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });

    child.on("error", () => {
      finish({ ok: false, error: "shazamkit_spawn_failed", status });
    });

    child.on("close", (code) => {
      if (settled) {
        return;
      }

      finish({
        ok: false,
        error:
          sawNoMatch || code === 0
            ? "shazamkit_no_match"
            : helperProcessError(stderr),
        status: isShazamKitAppServiceError(stderr)
          ? statusWithAppServiceStatus(status, "not-configured")
          : status,
      });
    });
  });
}

function statusWithAppServiceStatus(
  status: ShazamKitProviderStatus,
  appServiceStatus: ShazamKitProviderStatus["appServiceStatus"],
): ShazamKitProviderStatus {
  const appServiceStatusSource =
    appServiceStatus === "unknown" ? "unknown" : "runtime";

  return {
    ...status,
    appServiceConfigured: appServiceStatus === "configured",
    appServiceStatusSource,
    appServiceStatus,
    configured:
      status.available &&
      status.helperInstalled &&
      appServiceStatus !== "not-configured",
    note: shazamKitNote(
      status.available,
      status.helperInstalled,
      appServiceStatus,
    ),
  };
}

function recognizedTrackFromPayload(
  payload: Record<string, unknown>,
): ShazamKitRecognizedTrack | null {
  const title = cleanText(payload.title, 180);

  if (!title) {
    return null;
  }

  const shazamId = cleanText(payload.shazamID, 80);
  const appleMusicId = cleanText(payload.appleMusicID, 80);
  const artist = cleanText(payload.artist, 180);
  const webUrl = cleanText(payload.webURL, 260);
  const genres = Array.isArray(payload.genres)
    ? payload.genres
        .map((genre) => cleanText(genre, 80))
        .filter((genre): genre is string => Boolean(genre))
    : undefined;

  return {
    id: shazamId ?? appleMusicId ?? `shazam:${title}`,
    title,
    ...(artist ? { artist } : {}),
    ...(genres?.length ? { genres } : {}),
    ...(webUrl ? { webUrl } : {}),
    ...optionalNumber(payload.confidence, "confidence"),
    ...optionalNumber(payload.matchOffsetSeconds, "matchOffsetSeconds"),
    ...optionalNumber(payload.predictedOffsetSeconds, "predictedOffsetSeconds"),
  };
}

function parseJsonLine(line: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(line) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function cleanText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const cleaned = stripControlCharacters(value).trim();

  return cleaned ? cleaned.slice(0, maxLength) : null;
}

function cleanError(value: unknown): string | null {
  return cleanText(value, 160)?.replace(/\s+/g, "_").toLowerCase() ?? null;
}

function helperPayloadError(value: unknown): string {
  return isShazamKitAppServiceError(value)
    ? "shazamkit_app_service_required"
    : (cleanError(value) ?? "shazamkit_helper_error");
}

function helperProcessError(value: unknown): string {
  return isShazamKitAppServiceError(value)
    ? "shazamkit_app_service_required"
    : (cleanError(value) ?? "shazamkit_helper_failed");
}

function isShazamKitAppServiceError(value: unknown): boolean {
  return (
    typeof value === "string" && value.includes("com.apple.ShazamKit error 202")
  );
}

function optionalNumber<TKey extends string>(
  value: unknown,
  key: TKey,
): Partial<Record<TKey, number>> {
  const numeric = Number(value);

  return Number.isFinite(numeric)
    ? ({ [key]: numeric } as Record<TKey, number>)
    : {};
}

function clampDurationSeconds(value: number): number {
  return Number.isFinite(value) ? Math.min(45, Math.max(8, value)) : 18;
}

function stripControlCharacters(value: string): string {
  return Array.from(value, (char) => {
    const code = char.charCodeAt(0);
    return code <= 31 || code === 127 ? " " : char;
  }).join("");
}

function shazamKitMode(
  available: boolean,
  helperInstalled: boolean,
): ShazamKitProviderStatus["mode"] {
  if (!available) {
    return "unsupported-platform";
  }

  return helperInstalled ? "native-helper" : "missing-helper";
}

function shazamKitNote(
  available: boolean,
  helperInstalled: boolean,
  appServiceStatus: ShazamKitProviderStatus["appServiceStatus"],
): string {
  if (!available) {
    return "ShazamKit is only available on Apple platforms.";
  }

  if (!helperInstalled) {
    return "Build the native ShazamKit helper before enabling recognition.";
  }

  if (appServiceStatus === "not-configured") {
    return "Enable the ShazamKit App Service for the bundle ID first.";
  }

  if (appServiceStatus === "unknown") {
    return "ShazamKit helper can test recognition; App Service is not verified yet.";
  }

  return "ShazamKit helper is ready for track recognition.";
}

function shazamKitAppServiceStatus(): ShazamKitProviderStatus["appServiceStatus"] {
  const configured = process.env.SHAZAMKIT_APP_SERVICE_ENABLED;

  if (configured === "1") {
    return "configured";
  }

  if (configured === "0") {
    return "not-configured";
  }

  return inferredAppServiceStatus;
}

function shazamKitAppServiceStatusSource(): ShazamKitProviderStatus["appServiceStatusSource"] {
  const configured = process.env.SHAZAMKIT_APP_SERVICE_ENABLED;

  if (configured === "1" || configured === "0") {
    return "env";
  }

  return inferredAppServiceStatus === "unknown" ? "unknown" : "runtime";
}

function appServiceExplicitlyDisabled(): boolean {
  return process.env.SHAZAMKIT_APP_SERVICE_ENABLED === "0";
}

function shazamKitHelperCandidates(): string[] {
  const resourcesPath =
    typeof process.resourcesPath === "string" ? process.resourcesPath : "";

  return [
    process.env.SHAZAMKIT_HELPER_PATH || "",
    resourcesPath ? path.join(resourcesPath, helperFileName) : "",
    path.resolve(process.cwd(), "build", "native", helperFileName),
    path.resolve(__dirname, "..", "build", "native", helperFileName),
  ].filter(Boolean);
}
