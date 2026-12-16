import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { WorkerRunResult, WorkerRunner } from "./workerRunner";
import { workerFailureMessage } from "./workerFailure";
import type { LibraryTrackChoice } from "./libraryTrackLinkTypes";

export type UploadFileStatus = {
  id: string;
  name: string;
  status: "uploading" | "processing" | "ready" | "error" | "cancelled";
  sizeBytes: number;
  createdAt: string;
  assetId?: string;
  error?: string;
  playNext: boolean;
  linkedTrackLabels?: string[];
};

export type UploadSessionStatus = {
  id: string;
  uploadToken?: string;
  uploadPageUrl?: string;
  expiresAt: string;
  files: UploadFileStatus[];
  trackChoices?: LibraryTrackChoice[];
};

export type UploadControllerOptions = {
  runtimeRoot: string;
  worker: WorkerRunner;
  onAssetReady: (assetId: string, playNext: boolean) => void;
};

type UploadControllerResult = {
  ok: boolean;
  status: number;
  payload: unknown;
};

const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([".mp4", ".mov", ".webm", ".mkv"]);

type UploadSession = UploadSessionStatus & {
  uploadToken: string;
  uploadPageUrl: string;
  expiresAtMs: number;
  inboxPath: string;
  trackChoices: LibraryTrackChoice[];
};

export class UploadController {
  private readonly options: UploadControllerOptions;
  private readonly sessions = new Map<string, UploadSession>();
  private readonly activeIngests = new Map<
    string,
    { cancel: () => void; filePath: string }
  >();
  private readonly activeUploads = new Map<
    string,
    { cancel: () => void; filePath: string }
  >();
  private ingestQueue: Promise<void> = Promise.resolve();

  constructor(options: UploadControllerOptions) {
    this.options = options;
  }

  createSession(
    baseUrl: string,
    trackChoices: readonly LibraryTrackChoice[] = [],
  ): UploadSessionStatus {
    this.pruneExpired();
    const id = `upload_${crypto.randomUUID().replaceAll("-", "")}`;
    const uploadToken = crypto.randomBytes(18).toString("base64url");
    const expiresAtMs = Date.now() + SESSION_TTL_MS;
    const inboxPath = path.join(
      this.options.runtimeRoot,
      "inbox",
      "uploads",
      id,
    );
    const uploadPageUrl = buildUploadPageUrl(baseUrl, id, uploadToken);
    const session: UploadSession = {
      id,
      uploadToken,
      uploadPageUrl,
      expiresAt: new Date(expiresAtMs).toISOString(),
      expiresAtMs,
      inboxPath,
      files: [],
      trackChoices: trackChoices.slice(0, 2_500),
    };

    fs.mkdirSync(inboxPath, { recursive: true });
    this.sessions.set(id, session);
    return publicSession(session, true);
  }

  getSession(id: string, uploadToken?: string): UploadSessionStatus | null {
    this.pruneExpired();
    const session = this.sessions.get(id);

    if (!session || !this.hasUploadAccess(session, uploadToken)) {
      return null;
    }

    return publicSession(session, true);
  }

  listSessions(includeToken = false): UploadSessionStatus[] {
    this.pruneExpired();
    return [...this.sessions.values()]
      .sort((left, right) => right.expiresAtMs - left.expiresAtMs)
      .map((session) => publicSession(session, includeToken));
  }

  async importLocalFiles(
    filePaths: readonly string[],
  ): Promise<UploadSessionStatus> {
    const createdSession = this.createSession("http://127.0.0.1/", []);
    const session = this.sessions.get(createdSession.id);
    if (!session) throw new Error("local_import_session_missing");

    for (const filePath of filePaths) {
      const sourceName = path.basename(filePath);
      const extension = path.extname(sourceName).toLowerCase();
      const filename = safeFilename(sourceName);
      const fileId = `file_${crypto.randomUUID().replaceAll("-", "")}`;
      const entry: UploadFileStatus = {
        id: fileId,
        name: filename,
        status: "processing",
        sizeBytes: 0,
        createdAt: new Date().toISOString(),
        playNext: false,
      };
      session.files.unshift(entry);

      try {
        if (!ALLOWED_EXTENSIONS.has(extension)) {
          throw new Error("unsupported_media_type");
        }
        const source = await fs.promises.stat(filePath);
        if (!source.isFile() || source.size > MAX_UPLOAD_BYTES) {
          throw new Error("invalid_media_file");
        }
        entry.sizeBytes = source.size;
        const targetPath = path.join(
          session.inboxPath,
          `${fileId}${extension}`,
        );
        await fs.promises.copyFile(filePath, targetPath);
        this.enqueueIngest(session, entry, targetPath, []);
      } catch (error) {
        entry.status = "error";
        entry.error = error instanceof Error ? error.message : String(error);
      }
    }

    return publicSession(session, false);
  }

  async receiveFile(
    id: string,
    uploadToken: string | undefined,
    requestUrl: URL,
    request: http.IncomingMessage,
  ): Promise<UploadControllerResult> {
    this.pruneExpired();
    const session = this.sessions.get(id);

    if (!session || !this.hasUploadAccess(session, uploadToken)) {
      return {
        ok: false,
        status: 401,
        payload: { ok: false, error: "unauthorized" },
      };
    }

    const originalName =
      requestUrl.searchParams.get("filename") ?? "upload.mp4";
    const filename = safeFilename(originalName);
    const extension = path.extname(filename).toLowerCase();

    if (!ALLOWED_EXTENSIONS.has(extension)) {
      return {
        ok: false,
        status: 400,
        payload: { ok: false, error: "unsupported_media_type" },
      };
    }

    const playNext = requestUrl.searchParams.get("playNext") === "1";
    const selectedTracks = resolveUploadTrackSelection(
      requestUrl,
      session.trackChoices,
    );
    if (!selectedTracks.ok) {
      return {
        ok: false,
        status: 400,
        payload: { ok: false, error: selectedTracks.error },
      };
    }
    const fileId = `file_${crypto.randomUUID().replaceAll("-", "")}`;
    const targetPath = path.join(session.inboxPath, `${fileId}${extension}`);
    const entry: UploadFileStatus = {
      id: fileId,
      name: filename,
      status: "uploading",
      sizeBytes: 0,
      createdAt: new Date().toISOString(),
      playNext,
      ...(selectedTracks.choices.length
        ? {
            linkedTrackLabels: selectedTracks.choices.map(
              (choice) => choice.label,
            ),
          }
        : {}),
    };

    session.files.unshift(entry);
    this.activeUploads.set(fileId, {
      cancel: () => request.destroy(new Error("Upload cancelled.")),
      filePath: targetPath,
    });

    try {
      entry.sizeBytes = await writeRequestToFile(request, targetPath);
      this.activeUploads.delete(fileId);

      if (entry.status === "cancelled") {
        fs.rmSync(targetPath, { force: true });
        return {
          ok: false,
          status: 499,
          payload: { ok: false, session: publicSession(session, true) },
        };
      }

      entry.status = "processing";
      this.enqueueIngest(session, entry, targetPath, selectedTracks.choices);
      return {
        ok: true,
        status: 202,
        payload: { ok: true, session: publicSession(session, true) },
      };
    } catch (error) {
      if (entry.status === "cancelled") {
        fs.rmSync(targetPath, { force: true });
        return {
          ok: false,
          status: 499,
          payload: { ok: false, session: publicSession(session, true) },
        };
      }

      entry.status = "error";
      entry.error = error instanceof Error ? error.message : String(error);
      fs.rmSync(targetPath, { force: true });
      return {
        ok: false,
        status: 400,
        payload: { ok: false, session: publicSession(session, true) },
      };
    } finally {
      this.activeUploads.delete(fileId);
    }
  }

  cancelFile(
    id: string,
    uploadToken: string | undefined,
    fileId: string,
  ): UploadControllerResult {
    this.pruneExpired();
    const session = this.sessions.get(id);

    if (!session || !this.hasUploadAccess(session, uploadToken)) {
      return {
        ok: false,
        status: 401,
        payload: { ok: false, error: "unauthorized" },
      };
    }

    return this.cancelSessionFile(session, fileId);
  }

  cancelFileForRemote(id: string, fileId: string): UploadControllerResult {
    this.pruneExpired();
    const session = this.sessions.get(id);

    if (!session) {
      return {
        ok: false,
        status: 404,
        payload: { ok: false, error: "not_found" },
      };
    }

    return this.cancelSessionFile(session, fileId);
  }

  private cancelSessionFile(
    session: UploadSession,
    fileId: string,
  ): UploadControllerResult {
    const entry = session.files.find((file) => file.id === fileId);

    if (!entry) {
      return {
        ok: false,
        status: 404,
        payload: { ok: false, error: "not_found" },
      };
    }

    const activeUpload = this.activeUploads.get(fileId);
    const activeIngest = this.activeIngests.get(fileId);

    if (!activeUpload && !activeIngest) {
      return {
        ok: false,
        status: 409,
        payload: {
          ok: false,
          error: "not_cancellable",
          session: publicSession(session, true),
        },
      };
    }

    entry.status = "cancelled";
    entry.error = undefined;
    const active = activeUpload ?? activeIngest;

    if (!active) {
      return {
        ok: false,
        status: 409,
        payload: {
          ok: false,
          error: "not_cancellable",
          session: publicSession(session, true),
        },
      };
    }

    activeUpload?.cancel();
    activeIngest?.cancel();
    this.activeUploads.delete(fileId);
    this.activeIngests.delete(fileId);
    fs.rmSync(active.filePath, { force: true });

    return {
      ok: true,
      status: 200,
      payload: { ok: true, session: publicSession(session, true) },
    };
  }

  private async ingestFile(
    session: UploadSession,
    entry: UploadFileStatus,
    filePath: string,
    selectedTracks: readonly LibraryTrackChoice[],
  ): Promise<void> {
    const args = [
      "ingest",
      filePath,
      "--data-dir",
      this.options.runtimeRoot,
      "--provider",
      "uploads",
      "--source-url",
      `upload://${session.id}/${entry.id}`,
    ];
    args.push(
      "--source-metadata-json",
      JSON.stringify(uploadSourceMetadata(entry.name, selectedTracks)),
    );
    args.push("--json");
    const handle = this.options.worker.runCancellable(args);
    this.activeIngests.set(entry.id, {
      cancel: handle.cancel,
      filePath,
    });

    try {
      const payload = parseWorkerJson<Array<Record<string, unknown>>>(
        await handle.promise,
      );

      if (entry.status === "cancelled") {
        fs.rmSync(filePath, { force: true });
        return;
      }

      const result = payload[0] ?? {};
      const status = String(result.status ?? "error");
      const assetId = String(result.asset_id ?? "");

      entry.status =
        status === "ready" || status === "duplicate" ? "ready" : "error";
      entry.assetId = assetId || undefined;
      entry.error =
        typeof result.error_message === "string"
          ? result.error_message
          : undefined;

      if (status === "duplicate") {
        fs.rmSync(filePath, { force: true });
      }

      if (entry.status === "ready" && assetId) {
        this.options.onAssetReady(assetId, entry.playNext);
      }
    } catch (error) {
      if (entry.status === "cancelled") {
        fs.rmSync(filePath, { force: true });
        return;
      }

      entry.status = "error";
      entry.error = error instanceof Error ? error.message : String(error);
    } finally {
      this.activeIngests.delete(entry.id);
    }
  }

  private enqueueIngest(
    session: UploadSession,
    entry: UploadFileStatus,
    filePath: string,
    selectedTracks: readonly LibraryTrackChoice[],
  ): void {
    this.ingestQueue = this.ingestQueue
      .catch(() => undefined)
      .then(() => this.ingestFile(session, entry, filePath, selectedTracks));
  }

  private hasUploadAccess(
    session: UploadSession,
    token: string | undefined,
  ): boolean {
    return Boolean(
      token &&
      token === session.uploadToken &&
      Date.now() <= session.expiresAtMs,
    );
  }

  private pruneExpired(): void {
    const now = Date.now();

    for (const [id, session] of this.sessions) {
      if (session.expiresAtMs < now) {
        this.sessions.delete(id);
      }
    }
  }
}

function parseWorkerJson<T>(result: WorkerRunResult): T {
  if (result.code !== 0) {
    throw new Error(workerFailureMessage(result));
  }

  try {
    return JSON.parse(result.stdout) as T;
  } catch {
    throw new Error("Worker did not return valid JSON.");
  }
}

async function writeRequestToFile(
  request: http.IncomingMessage,
  targetPath: string,
): Promise<number> {
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
  const stream = fs.createWriteStream(targetPath, { flags: "wx", mode: 0o600 });
  let size = 0;

  try {
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;

      if (size > MAX_UPLOAD_BYTES) {
        throw new Error("Upload exceeds the 2 GB limit.");
      }

      if (!stream.write(buffer)) {
        await new Promise<void>((resolve) => stream.once("drain", resolve));
      }
    }
  } finally {
    await endWriteStream(stream);
  }

  return size;
}

function endWriteStream(stream: fs.WriteStream): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.once("error", reject);
    stream.end(() => {
      stream.off("error", reject);
      resolve();
    });
  });
}

function safeFilename(filename: string): string {
  const base = path
    .basename(filename)
    .replace(/[^\w. -]/g, "_")
    .trim();
  const extension = path.extname(base);
  const stem = path.basename(base, extension).slice(0, 160 - extension.length);
  return `${stem}${extension}` || "upload.mp4";
}

function buildUploadPageUrl(
  baseUrl: string,
  sessionId: string,
  uploadToken: string,
): string {
  const url = new URL(baseUrl);
  url.hash = `/upload?session=${encodeURIComponent(sessionId)}&uploadToken=${encodeURIComponent(
    uploadToken,
  )}`;
  return url.toString();
}

function publicSession(
  session: UploadSession,
  includeToken: boolean,
): UploadSessionStatus {
  return {
    id: session.id,
    uploadToken: includeToken ? session.uploadToken : undefined,
    uploadPageUrl: includeToken ? session.uploadPageUrl : undefined,
    expiresAt: session.expiresAt,
    files: session.files,
    trackChoices: includeToken ? session.trackChoices : undefined,
  };
}

export function resolveUploadTrackSelection(
  requestUrl: URL,
  choices: readonly LibraryTrackChoice[],
): { ok: true; choices: LibraryTrackChoice[] } | { ok: false; error: string } {
  const requestedIds = [...new Set(requestUrl.searchParams.getAll("track"))];
  if (requestedIds.length > 20) {
    return { ok: false, error: "too_many_track_links" };
  }
  const choicesById = new Map(
    choices.map((choice) => [choice.canonicalTrackId, choice]),
  );
  const selected = requestedIds.map((id) => choicesById.get(id));
  if (selected.some((choice) => !choice)) {
    return { ok: false, error: "unknown_track_choice" };
  }
  return {
    ok: true,
    choices: selected.filter((choice): choice is LibraryTrackChoice =>
      Boolean(choice),
    ),
  };
}

export function uploadSourceMetadata(
  filename: string,
  selectedTracks: readonly LibraryTrackChoice[],
): Record<string, unknown> {
  const title = path.basename(filename, path.extname(filename)).trim();
  return {
    title: title || "Upload",
    upload_original_name: filename,
    ...(selectedTracks.length
      ? {
          track_links: selectedTracks.map((choice) => ({
            artist: choice.artist,
            canonicalTrackId: choice.canonicalTrackId,
            matchScore: 100,
            source: "manual",
            title: choice.title,
            trackIds: choice.trackIds,
          })),
        }
      : {}),
  };
}
