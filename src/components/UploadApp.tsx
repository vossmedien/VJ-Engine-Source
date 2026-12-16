import { Upload, XCircle } from "lucide-react";
import "../styles/remote.css";
import "../styles/remote-forms.css";
import "../styles/remote-ops.css";
import "../styles/remote-upload.css";
import "../styles/remote-mobile.css";
import "../styles/track-multiselect.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Messages } from "../i18n";
import { TrackMultiSelect } from "./TrackMultiSelect";

type UploadProgress = {
  fileName: string;
  loadedBytes: number;
  percent: number;
  totalBytes: number;
};

type UploadResponsePayload = {
  ok?: boolean;
  session?: UploadSessionStatus;
  error?: string;
};

const UPLOAD_CANCELLED_ERROR = "upload_cancelled";

export function UploadApp({ messages }: { messages: Messages }) {
  const params = useMemo(() => readUploadParams(), []);
  const remoteUrl = useMemo(() => readRemoteUrl(), []);
  const [session, setSession] = useState<UploadSessionStatus | null>(null);
  const [playNext, setPlayNext] = useState(true);
  const [selectedTrackIds, setSelectedTrackIds] = useState<string[]>(
    () => params.trackIds,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cancellingFileId, setCancellingFileId] = useState("");
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(
    null,
  );
  const uploadRequestRef = useRef<XMLHttpRequest | null>(null);

  const loadSession = useCallback(async () => {
    if (!params.session || !params.uploadToken) {
      return;
    }

    const response = await fetch(
      `/api/uploads/${encodeURIComponent(params.session)}?uploadToken=${encodeURIComponent(
        params.uploadToken,
      )}`,
    );
    const payload = (await response.json()) as {
      ok?: boolean;
      session?: UploadSessionStatus;
      error?: string;
    };

    if (!payload.ok || !payload.session) {
      setError(messages.remote.errors.unauthorized);
      return;
    }

    setError("");
    setSession(payload.session);
  }, [messages, params.session, params.uploadToken]);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      if (!cancelled) {
        void loadSession();
      }
    };
    const initialTimer = window.setTimeout(refresh, 0);
    const timer = window.setInterval(refresh, 2000);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
    };
  }, [loadSession]);

  const uploadFile = useCallback(
    async (file: File) => {
      if (!params.session || !params.uploadToken) {
        return;
      }

      setBusy(true);
      setError("");
      setUploadProgress(initialUploadProgress(file));

      try {
        const url = new URL(
          `/api/uploads/${encodeURIComponent(params.session)}/files`,
          window.location.origin,
        );
        url.searchParams.set("uploadToken", params.uploadToken);
        url.searchParams.set("filename", file.name);
        url.searchParams.set("playNext", playNext ? "1" : "0");
        for (const trackId of selectedTrackIds) {
          url.searchParams.append("track", trackId);
        }
        const payload = await uploadWithProgress({
          file,
          url,
          onProgress: setUploadProgress,
          onRequest: (request) => {
            uploadRequestRef.current = request;
          },
        });

        if (!payload.ok) {
          setError(payload.error || messages.remote.errors.commandFailed);
        }

        if (payload.session) {
          setSession(payload.session);
        }
      } catch (requestError) {
        if (isUploadCancelledError(requestError)) {
          setError(messages.operations.feedback.cancelled);
          return;
        }

        setError(
          requestError instanceof Error
            ? requestError.message
            : String(requestError),
        );
      } finally {
        uploadRequestRef.current = null;
        setUploadProgress(null);
        setBusy(false);
      }
    },
    [messages, params.session, params.uploadToken, playNext, selectedTrackIds],
  );

  const cancelUpload = useCallback(() => {
    uploadRequestRef.current?.abort();
  }, []);

  const cancelProcessingFile = useCallback(
    async (file: UploadFileStatus) => {
      if (!params.session || !params.uploadToken) {
        return;
      }

      setCancellingFileId(file.id);
      setError("");

      try {
        const response = await fetch(
          `/api/uploads/${encodeURIComponent(params.session)}/files/${encodeURIComponent(
            file.id,
          )}/cancel?uploadToken=${encodeURIComponent(params.uploadToken)}`,
          { method: "POST" },
        );
        const payload = (await response.json()) as {
          ok?: boolean;
          session?: UploadSessionStatus;
          error?: string;
        };

        if (!payload.ok) {
          setError(payload.error || messages.remote.errors.commandFailed);
        }

        if (payload.session) {
          setSession(payload.session);
        }
      } catch (requestError) {
        setError(
          requestError instanceof Error
            ? requestError.message
            : String(requestError),
        );
      } finally {
        setCancellingFileId("");
      }
    },
    [messages, params.session, params.uploadToken],
  );

  return (
    <main className="remote-shell">
      <div className="remote-app">
        <header className="remote-header">
          <div>
            <h1>{messages.operations.phoneUpload}</h1>
          </div>
          {remoteUrl ? (
            <a className="remote-back-link" href={remoteUrl}>
              {messages.operations.backToRemote}
            </a>
          ) : null}
        </header>

        <section className="remote-card">
          <h2>{messages.operations.uploadVideo}</h2>
          {error ? <p>{error}</p> : null}
          <label className="remote-range">
            <span>{messages.operations.aiPlayNext}</span>
            <input
              checked={playNext}
              type="checkbox"
              onChange={(event) => setPlayNext(event.currentTarget.checked)}
            />
          </label>
          <TrackMultiSelect
            choices={session?.trackChoices ?? []}
            disabled={busy}
            messages={messages}
            selectedIds={selectedTrackIds}
            onChange={setSelectedTrackIds}
          />
          <label className="upload-drop">
            <Upload size={26} />
            <span>
              {busy
                ? messages.hardening.status.running
                : messages.operations.selectVideo}
            </span>
            <input
              accept=".mp4,.mov,.webm,.mkv,video/mp4,video/quicktime,video/webm"
              disabled={busy}
              type="file"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];

                if (file) {
                  void uploadFile(file);
                }
              }}
            />
          </label>
          {uploadProgress ? (
            <UploadProgressBar messages={messages} progress={uploadProgress} />
          ) : null}
          {busy ? (
            <button
              className="upload-cancel-button"
              type="button"
              onClick={cancelUpload}
            >
              <XCircle size={16} />
              <span>{messages.operations.cancelRun}</span>
            </button>
          ) : null}
        </section>

        {session ? (
          <section className="remote-card">
            <h2>{messages.operations.uploadFiles}</h2>
            <div className="remote-list">
              {session.files.map((file) => (
                <div className="upload-file-row" key={file.id}>
                  <span>{file.name}</span>
                  {file.linkedTrackLabels?.length ? (
                    <small>{file.linkedTrackLabels.join(" · ")}</small>
                  ) : (
                    <small>{messages.operations.noTrackAssignment}</small>
                  )}
                  <strong>{messages.operations.status[file.status]}</strong>
                  {file.status === "processing" ? (
                    <button
                      aria-label={`${messages.operations.cancelRun}: ${
                        file.name
                      }`}
                      disabled={cancellingFileId === file.id}
                      title={messages.operations.cancelRun}
                      type="button"
                      onClick={() => void cancelProcessingFile(file)}
                    >
                      <XCircle size={16} />
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </main>
  );
}

function UploadProgressBar({
  messages,
  progress,
}: {
  messages: Messages;
  progress: UploadProgress;
}) {
  return (
    <div className="upload-progress">
      <span>
        {messages.operations.uploadProgress}: {progress.percent}%
      </span>
      <strong>{progress.fileName}</strong>
      <i>
        <b style={{ transform: `scaleX(${progress.percent / 100})` }} />
      </i>
    </div>
  );
}

function initialUploadProgress(file: File): UploadProgress {
  return {
    fileName: file.name,
    loadedBytes: 0,
    percent: 0,
    totalBytes: file.size,
  };
}

function uploadWithProgress({
  file,
  onProgress,
  onRequest,
  url,
}: {
  file: File;
  onProgress: (progress: UploadProgress) => void;
  onRequest: (request: XMLHttpRequest) => void;
  url: URL;
}): Promise<UploadResponsePayload> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    onRequest(request);
    request.open("POST", url.toString());
    request.setRequestHeader(
      "content-type",
      file.type || "application/octet-stream",
    );
    request.upload.onprogress = (event) => {
      const totalBytes = event.lengthComputable ? event.total : file.size;
      const loadedBytes = event.loaded;
      const percent = totalBytes
        ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100))
        : 0;
      onProgress({
        fileName: file.name,
        loadedBytes,
        percent,
        totalBytes,
      });
    };
    request.onerror = () => reject(new Error("Upload failed."));
    request.onabort = () => reject(new Error(UPLOAD_CANCELLED_ERROR));
    request.onload = () => resolve(parseUploadResponse(request.responseText));
    request.send(file);
  });
}

function parseUploadResponse(responseText: string): UploadResponsePayload {
  try {
    return JSON.parse(responseText) as UploadResponsePayload;
  } catch {
    return { ok: false, error: "invalid_response" };
  }
}

function isUploadCancelledError(error: unknown): boolean {
  return error instanceof Error && error.message === UPLOAD_CANCELLED_ERROR;
}

function readUploadParams(): {
  session: string;
  uploadToken: string;
  trackIds: string[];
} {
  const [, rawQuery = ""] = window.location.hash.split("?", 2);
  const params = new URLSearchParams(rawQuery);

  return {
    session: params.get("session") ?? "",
    uploadToken: params.get("uploadToken") ?? "",
    trackIds: [...new Set(params.getAll("track"))].slice(0, 20),
  };
}

function readRemoteUrl(): string {
  const token = localStorage.getItem("vj-engine.remote-token") ?? "";

  if (!token) {
    return "";
  }

  const url = new URL(window.location.href);
  url.search = `?token=${encodeURIComponent(token)}`;
  url.hash = "/remote";
  return url.toString();
}
