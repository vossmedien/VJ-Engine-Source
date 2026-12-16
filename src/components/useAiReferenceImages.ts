import { useCallback, useState } from "react";
import type { Messages } from "../i18n";
import type { OperationFeedback } from "./operationFeedbackLogic";
import {
  type AiReferenceImagesPayload,
  referenceImagesUrl,
  referenceImageUploadUrl,
  remoteApiBaseUrl,
} from "./remoteAiReferenceImages";

type ReferenceAccess = {
  baseUrl: string;
  token: string;
};

export function useAiReferenceImages({
  messages,
  onFeedback,
}: {
  messages: Messages;
  onFeedback: (feedback: Omit<OperationFeedback, "id">) => void;
}) {
  const [referenceImages, setReferenceImages] = useState<
    AiReferenceImageStatus[]
  >([]);
  const [referenceImageBaseUrl, setReferenceImageBaseUrl] = useState("");
  const [referenceImageToken, setReferenceImageToken] = useState("");
  const [uploadingReferenceIndex, setUploadingReferenceIndex] = useState<
    number | null
  >(null);

  const resolveAccess = useCallback(async (): Promise<ReferenceAccess> => {
    if (!window.vjEngine) {
      throw new Error(messages.remote.errors.commandFailed);
    }

    const status = await window.vjEngine.getRemoteStatus();
    const token = status.token ?? "";

    if (!status.enabled || (status.tokenRequired && !token)) {
      throw new Error(messages.remote.errors.commandFailed);
    }

    const baseUrl = remoteApiBaseUrl(status);
    setReferenceImageBaseUrl(baseUrl);
    setReferenceImageToken(token);
    return { baseUrl, token };
  }, [messages]);

  const loadReferenceImages = useCallback(async () => {
    try {
      const access = await resolveAccess();
      const response = await fetch(
        referenceImagesUrl(access.token, access.baseUrl),
      );
      const payload = (await response.json()) as AiReferenceImagesPayload;

      if (payload.ok) {
        setReferenceImages(payload.images ?? []);
      }
    } catch {
      setReferenceImages([]);
    }
  }, [resolveAccess]);

  const uploadReferenceForTheme = useCallback(
    async (
      file: File | null | undefined,
      themeIndex: number,
      onUploaded: (imageId: string) => void,
    ) => {
      if (!file || uploadingReferenceIndex !== null) {
        return;
      }

      setUploadingReferenceIndex(themeIndex);

      try {
        const access = await resolveAccess();
        const response = await fetch(
          referenceImageUploadUrl(access.token, file.name, access.baseUrl),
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
          throw new Error(
            payload.error ?? messages.remote.errors.commandFailed,
          );
        }

        setReferenceImages(payload.images ?? [payload.image]);
        onUploaded(payload.image.id);
        onFeedback({
          tone: "success",
          title: messages.operations.aiReferenceImages,
          detail: payload.image.name,
        });
      } catch (error) {
        onFeedback({
          tone: "error",
          title: messages.operations.aiUploadReferenceImage,
          detail: error instanceof Error ? error.message : String(error),
        });
      } finally {
        setUploadingReferenceIndex(null);
      }
    },
    [messages, onFeedback, resolveAccess, uploadingReferenceIndex],
  );

  return {
    loadReferenceImages,
    referenceImageBaseUrl,
    referenceImages,
    referenceImageToken,
    uploadReferenceForTheme,
    uploadingReferenceIndex,
  };
}
