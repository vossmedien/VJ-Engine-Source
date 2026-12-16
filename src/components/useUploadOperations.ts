import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Messages } from "../i18n";
import { errorText, type OperationFeedback } from "./operationFeedbackLogic";

type UseUploadOperationsOptions = {
  messages: Messages;
  onFeedback: (feedback: Omit<OperationFeedback, "id">) => void;
  onLibraryReady: () => void;
};

export function useUploadOperations({
  messages,
  onFeedback,
  onLibraryReady,
}: UseUploadOperationsOptions) {
  const [uploadSession, setUploadSession] =
    useState<UploadSessionStatus | null>(null);
  const [uploadQr, setUploadQr] = useState("");
  const [uploadPending, setUploadPending] = useState(false);
  const [selectedTrackIds, setSelectedTrackIds] = useState<string[]>([]);
  const [cancellingUploadFileId, setCancellingUploadFileId] = useState("");
  const observedReadyFilesRef = useRef<Set<string>>(new Set());
  const uploadSessionId = uploadSession?.id;
  const uploadSessionToken = uploadSession?.uploadToken;
  const uploadPageUrl = uploadSession?.uploadPageUrl
    ? uploadPageUrlWithTracks(uploadSession.uploadPageUrl, selectedTrackIds)
    : "";

  const observeReadyFiles = useCallback(
    (session: UploadSessionStatus) => {
      let hasNewReadyFile = false;

      for (const file of session.files) {
        if (file.status !== "ready" || !file.assetId) {
          continue;
        }

        if (!observedReadyFilesRef.current.has(file.id)) {
          observedReadyFilesRef.current.add(file.id);
          hasNewReadyFile = true;
        }
      }

      if (hasNewReadyFile) {
        onLibraryReady();
      }
    },
    [onLibraryReady],
  );

  const createUpload = useCallback(async () => {
    if (!window.vjEngine) {
      return;
    }

    setUploadPending(true);

    try {
      const nextSession = await window.vjEngine.createUploadSession();
      observedReadyFilesRef.current = new Set();
      setUploadSession(nextSession);
      onFeedback({
        tone: "success",
        title: messages.operations.feedback.uploadReady,
        detail: messages.operations.feedback.uploadReadyDetail,
      });
    } catch (error) {
      onFeedback({
        tone: "error",
        title: messages.operations.feedback.uploadFailed,
        detail: errorText(error),
      });
    } finally {
      setUploadPending(false);
    }
  }, [messages, onFeedback]);

  const cancelUploadFile = useCallback(
    async (
      file: UploadFileStatus,
      options: { quiet?: boolean } = {},
    ): Promise<boolean> => {
      if (!window.vjEngine || !uploadSessionId || !uploadSessionToken) {
        return false;
      }

      setCancellingUploadFileId(file.id);

      try {
        const nextSession = await window.vjEngine.cancelUploadFile(
          uploadSessionId,
          uploadSessionToken,
          file.id,
        );

        if (nextSession) {
          setUploadSession(nextSession);
        }

        if (!options.quiet) {
          onFeedback({
            tone: "info",
            title: messages.operations.feedback.cancelled,
            detail: messages.operations.feedback.cancelledDetail.replace(
              "{count}",
              "1",
            ),
          });
        }
        return Boolean(nextSession);
      } catch {
        if (!options.quiet) {
          onFeedback({
            tone: "error",
            title: messages.operations.feedback.uploadFailed,
            detail: messages.remote.errors.commandFailed,
          });
        }
        return false;
      } finally {
        setCancellingUploadFileId("");
      }
    },
    [messages, onFeedback, uploadSessionId, uploadSessionToken],
  );

  useEffect(() => {
    if (!window.vjEngine || !uploadSessionId || !uploadSessionToken) {
      return;
    }

    let cancelled = false;
    const refreshSession = async () => {
      const nextSession = await window.vjEngine?.getUploadSession(
        uploadSessionId,
        uploadSessionToken,
      );

      if (!cancelled && nextSession) {
        setUploadSession(nextSession);
        observeReadyFiles(nextSession);
      }
    };
    const timer = window.setInterval(() => void refreshSession(), 2500);
    void refreshSession();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [observeReadyFiles, uploadSessionId, uploadSessionToken]);

  useEffect(() => {
    let cancelled = false;
    const url = uploadPageUrl;
    const qrRequest = url
      ? QRCode.toDataURL(url, {
          margin: 1,
          width: 150,
          color: { dark: "#101116", light: "#f4f6f8" },
        })
      : Promise.resolve("");

    void qrRequest.then((dataUrl) => {
      if (!cancelled) {
        setUploadQr(dataUrl);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [uploadPageUrl]);

  return {
    cancellingUploadFileId,
    cancelUploadFile,
    createUpload,
    uploadPending,
    uploadPageUrl,
    uploadQr,
    uploadSession,
    selectedTrackIds,
    setSelectedTrackIds,
  };
}

export type UploadOperations = ReturnType<typeof useUploadOperations>;

function uploadPageUrlWithTracks(
  rawUrl: string,
  trackIds: readonly string[],
): string {
  const url = new URL(rawUrl);
  const [route, rawQuery = ""] = url.hash.slice(1).split("?", 2);
  const params = new URLSearchParams(rawQuery);
  params.delete("track");
  for (const trackId of trackIds.slice(0, 20)) {
    params.append("track", trackId);
  }
  url.hash = `${route}?${params.toString()}`;
  return url.toString();
}
