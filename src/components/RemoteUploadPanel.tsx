import { ExternalLink, Loader2, Upload, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Messages } from "../i18n";
import type { LibraryTrackChoice } from "../lib/libraryTrackLinkTypes";
import { TrackMultiSelect } from "./TrackMultiSelect";
import {
  forgetUploadSession,
  readStoredUploadSession,
  storeUploadSession,
} from "./remoteUploadSessionStore";
import {
  readyUploadFileIds,
  uploadReadyFilesToNotify,
} from "./remoteUploadReadiness";

export function RemoteUploadPanel({
  messages,
  onUploadReady,
  token,
}: {
  messages: Messages;
  onUploadReady?: (
    file: UploadFileStatus,
    session: UploadSessionStatus,
  ) => void;
  token: string;
}) {
  const [session, setSession] = useState<UploadSessionStatus | null>(() =>
    readStoredUploadSession(),
  );
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [cancellingFileId, setCancellingFileId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [trackChoices, setTrackChoices] = useState<LibraryTrackChoice[]>(
    () => session?.trackChoices ?? [],
  );
  const [selectedTrackIds, setSelectedTrackIds] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const observedReadyFileIdsRef = useRef<Set<string>>(
    readyUploadFileIds(session),
  );
  const sessionId = session?.id ?? "";
  const uploadToken = session?.uploadToken ?? "";

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/library/track-catalog?token=${encodeURIComponent(token)}`)
      .then((response) => response.json())
      .then(
        (payload: {
          ok?: boolean;
          result?: { choices?: LibraryTrackChoice[] };
        }) => {
          if (
            !cancelled &&
            payload.ok &&
            Array.isArray(payload.result?.choices)
          ) {
            setTrackChoices(payload.result.choices);
          }
        },
      )
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [token]);

  const rememberSession = useCallback((nextSession: UploadSessionStatus) => {
    storeUploadSession(nextSession);
    setSession(nextSession);
    if (nextSession.trackChoices?.length) {
      setTrackChoices(nextSession.trackChoices);
    }
  }, []);

  const clearSession = useCallback(() => {
    forgetUploadSession();
    setSession(null);
  }, []);

  const loadSession = useCallback(async () => {
    if (!sessionId || !uploadToken) {
      return;
    }

    const response = await fetch(
      `/api/uploads/${encodeURIComponent(sessionId)}?uploadToken=${encodeURIComponent(
        uploadToken,
      )}`,
    );
    const payload = (await response.json()) as {
      ok?: boolean;
      session?: UploadSessionStatus;
      error?: string;
    };

    if (!payload.ok || !payload.session) {
      clearSession();
      setError(payload.error ?? messages.remote.errors.unauthorized);
      return;
    }

    setError("");
    rememberSession(payload.session);
  }, [clearSession, messages, rememberSession, sessionId, uploadToken]);

  useEffect(() => {
    if (!sessionId || !uploadToken) {
      return;
    }

    let cancelled = false;
    const refresh = () => {
      if (!cancelled) {
        void loadSession().catch((requestError) => {
          setError(
            requestError instanceof Error
              ? requestError.message
              : String(requestError),
          );
        });
      }
    };
    const timer = window.setInterval(refresh, 2000);
    refresh();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [loadSession, sessionId, uploadToken]);

  useEffect(() => {
    if (!session) {
      return;
    }

    const readyFiles = uploadReadyFilesToNotify(
      session,
      observedReadyFileIdsRef.current,
    );

    for (const file of readyFiles) {
      onUploadReady?.(file, session);
    }
  }, [onUploadReady, session]);

  const createUploadSession =
    useCallback(async (): Promise<UploadSessionStatus | null> => {
      setBusy(true);
      setError("");
      setNotice("");

      try {
        const response = await fetch(
          `/api/uploads/sessions?token=${encodeURIComponent(token)}`,
          { method: "POST" },
        );
        const payload = (await response.json()) as {
          ok?: boolean;
          session?: UploadSessionStatus;
          error?: string;
        };

        if (!payload.ok || !payload.session?.uploadPageUrl) {
          setError(payload.error ?? messages.remote.errors.commandFailed);
          return null;
        }

        rememberSession(payload.session);
        setNotice(messages.operations.feedback.uploadReadyDetail);
        return payload.session;
      } catch (requestError) {
        setError(
          requestError instanceof Error
            ? requestError.message
            : String(requestError),
        );
        return null;
      } finally {
        setBusy(false);
      }
    }, [messages, rememberSession, token]);

  const ensureUploadSession = useCallback(async () => {
    if (session?.id && session.uploadToken) {
      return session;
    }

    return createUploadSession();
  }, [createUploadSession, session]);

  const openUpload = useCallback(() => {
    if (session?.uploadPageUrl) {
      window.location.assign(uploadUrlForCurrentOrigin(session.uploadPageUrl));
    }
  }, [session]);

  const uploadVideoFile = useCallback(
    async (file: File | null | undefined) => {
      if (!file || uploading) {
        return;
      }

      setUploading(true);
      setError("");
      setNotice(`${messages.operations.uploadVideo}: ${file.name}`);

      try {
        const nextSession = await ensureUploadSession();

        if (!nextSession?.id || !nextSession.uploadToken) {
          return;
        }

        const response = await fetch(
          uploadFileUrl(nextSession, file.name, true, selectedTrackIds),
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
          session?: UploadSessionStatus;
          error?: string;
        };

        if (!payload.ok) {
          setError(payload.error ?? messages.remote.errors.commandFailed);
        }

        if (payload.session) {
          rememberSession(payload.session);
        }
      } catch (requestError) {
        setError(
          requestError instanceof Error
            ? requestError.message
            : String(requestError),
        );
      } finally {
        setUploading(false);

        if (fileInputRef.current) {
          fileInputRef.current.value = "";
        }
      }
    },
    [
      ensureUploadSession,
      messages,
      rememberSession,
      selectedTrackIds,
      uploading,
    ],
  );

  const cancelProcessingFile = useCallback(
    async (file: UploadFileStatus) => {
      if (!sessionId || !uploadToken || !isCancellableUploadStatus(file)) {
        return;
      }

      setCancellingFileId(file.id);
      setError("");
      setNotice("");

      try {
        const response = await fetch(
          `/api/uploads/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(
            file.id,
          )}/cancel?uploadToken=${encodeURIComponent(uploadToken)}`,
          { method: "POST" },
        );
        const payload = (await response.json()) as {
          ok?: boolean;
          session?: UploadSessionStatus;
          error?: string;
        };

        if (!payload.ok) {
          setError(payload.error ?? messages.remote.errors.commandFailed);
        } else {
          setNotice(messages.operations.feedback.cancelled);
        }

        if (payload.session) {
          rememberSession(payload.session);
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
    [messages, rememberSession, sessionId, uploadToken],
  );

  const expiresAt = session
    ? new Intl.DateTimeFormat(undefined, {
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(session.expiresAt))
    : "";

  return (
    <section className="remote-card remote-upload-card">
      <h2>{messages.operations.phoneUpload}</h2>
      <p className="remote-ai-note">{messages.operations.phoneUploadHint}</p>
      {error ? <p className="remote-error">{error}</p> : null}
      {session ? (
        <p className="remote-ai-note">
          {messages.operations.uploadReadyUntil}: {expiresAt}
        </p>
      ) : null}
      <TrackMultiSelect
        choices={trackChoices}
        disabled={uploading || busy}
        messages={messages}
        selectedIds={selectedTrackIds}
        onChange={setSelectedTrackIds}
      />
      <div className="remote-action-grid">
        <input
          ref={fileInputRef}
          accept=".mp4,.mov,.webm,.mkv,video/mp4,video/quicktime,video/webm"
          hidden
          type="file"
          onChange={(event) =>
            void uploadVideoFile(event.currentTarget.files?.[0])
          }
        />
        <button
          className={uploading ? "pending" : "primary"}
          disabled={uploading || busy}
          type="button"
          onClick={() => fileInputRef.current?.click()}
        >
          {uploading ? (
            <Loader2 className="spin-icon" size={18} />
          ) : (
            <Upload size={18} />
          )}
          <span>
            {uploading
              ? messages.operations.status.uploading
              : messages.operations.uploadVideo}
          </span>
        </button>
        <button
          className={busy ? "pending" : ""}
          disabled={busy || uploading}
          type="button"
          onClick={() => void createUploadSession()}
        >
          {busy ? (
            <Loader2 className="spin-icon" size={18} />
          ) : (
            <Upload size={18} />
          )}
          <span>
            {session
              ? messages.operations.newUploadLink
              : messages.operations.createUpload}
          </span>
        </button>
        <button
          disabled={!session?.uploadPageUrl || uploading}
          type="button"
          onClick={openUpload}
        >
          <ExternalLink size={18} />
          <span>{messages.operations.openUpload}</span>
        </button>
      </div>
      {notice ? <p className="remote-ai-note">{notice}</p> : null}
      {session ? (
        <section className="remote-upload-session">
          <h3>{messages.operations.uploadFiles}</h3>
          {session.files.length ? (
            <div className="remote-list">
              {session.files.map((file) => (
                <RemoteUploadFileRow
                  cancelling={cancellingFileId === file.id}
                  file={file}
                  key={file.id}
                  messages={messages}
                  onCancel={cancelProcessingFile}
                />
              ))}
            </div>
          ) : (
            <p className="operation-activity-empty">
              {messages.operations.noUploadFiles}
            </p>
          )}
        </section>
      ) : null}
    </section>
  );
}

export function RemoteUploadFileRow({
  cancelling,
  file,
  messages,
  onCancel,
}: {
  cancelling: boolean;
  file: UploadFileStatus;
  messages: Messages;
  onCancel: (file: UploadFileStatus) => void;
}) {
  const cancelLabel = cancelling
    ? messages.operations.cancelRunPending
    : messages.operations.cancelRun;

  return (
    <div className="upload-file-row">
      <span>{file.name}</span>
      <small>
        {file.linkedTrackLabels?.length
          ? file.linkedTrackLabels.join(" · ")
          : messages.operations.noTrackAssignment}
      </small>
      <strong>{messages.operations.status[file.status]}</strong>
      {isCancellableUploadStatus(file) ? (
        <button
          aria-busy={cancelling}
          aria-label={`${cancelLabel}: ${file.name}`}
          className={cancelling ? "cancelling" : ""}
          disabled={cancelling}
          title={cancelLabel}
          type="button"
          onClick={() => void onCancel(file)}
        >
          {cancelling ? (
            <Loader2 className="spin-icon" size={16} />
          ) : (
            <XCircle size={16} />
          )}
          <span>{cancelLabel}</span>
        </button>
      ) : null}
    </div>
  );
}

function uploadUrlForCurrentOrigin(uploadPageUrl: string): string {
  const uploadUrl = new URL(uploadPageUrl);
  const currentUrl = new URL(window.location.href);
  uploadUrl.protocol = currentUrl.protocol;
  uploadUrl.host = currentUrl.host;
  return uploadUrl.toString();
}

function uploadFileUrl(
  session: UploadSessionStatus,
  filename: string,
  playNext: boolean,
  trackIds: readonly string[] = [],
): string {
  const params = new URLSearchParams({
    filename,
    uploadToken: session.uploadToken ?? "",
  });

  if (playNext) {
    params.set("playNext", "1");
  }
  for (const trackId of trackIds) {
    params.append("track", trackId);
  }

  return `/api/uploads/${encodeURIComponent(session.id)}/files?${params}`;
}

function isCancellableUploadStatus(file: UploadFileStatus): boolean {
  return file.status === "uploading" || file.status === "processing";
}
