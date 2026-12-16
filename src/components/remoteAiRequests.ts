import type { Messages } from "../i18n";

export async function fetchRemoteAiJson<TPayload>(
  url: string,
  messages: Messages,
  init?: RequestInit,
): Promise<TPayload> {
  let response: Response;

  try {
    response = await fetch(url, { cache: "no-store", ...init });
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }

    throw new Error(
      formatRemoteText(messages.operations.remoteAiConnectionFailed, {
        cause: remoteRequestErrorMessage(error),
      }),
    );
  }

  const payload = await parseRemoteJson(response);
  const error = remotePayloadError(payload);

  if (!response.ok) {
    throw new Error(
      formatRemoteText(messages.operations.remoteAiHttpFailed, {
        detail: error || response.statusText || "HTTP error",
        status: response.status,
      }),
    );
  }

  return payload as TPayload;
}

async function parseRemoteJson(response: Response): Promise<unknown> {
  const text = await response.text();

  if (!text.trim()) {
    return {};
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { error: text.trim().slice(0, 500) };
  }
}

function remotePayloadError(payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    return "";
  }

  const error = (payload as { error?: unknown }).error;
  return typeof error === "string" ? error : "";
}

function remoteRequestErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return String(error || "network error");
}

function formatRemoteText(
  template: string,
  values: Record<string, string | number>,
): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
