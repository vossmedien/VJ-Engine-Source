import http from "node:http";

export type RemoteRuntimeApiOptions = {
  acknowledgeWorkerJobFailures?: (ids?: string[]) => unknown;
  broadcast: () => void;
  hasValidToken: () => boolean;
  listWorkerJobFailures?: () => unknown;
  request: http.IncomingMessage;
  requestUrl: URL;
  response: http.ServerResponse;
};

export async function handleRuntimeApiRequest({
  acknowledgeWorkerJobFailures,
  broadcast,
  hasValidToken,
  listWorkerJobFailures,
  request,
  requestUrl,
  response,
}: RemoteRuntimeApiOptions): Promise<void> {
  if (!hasValidToken()) {
    writeJson(response, 401, { ok: false, error: "unauthorized" });
    return;
  }

  if (
    request.method === "GET" &&
    requestUrl.pathname === "/api/runtime/worker-errors"
  ) {
    writeJson(response, 200, {
      ok: true,
      failures: listWorkerJobFailures?.() ?? [],
    });
    return;
  }

  if (
    request.method === "POST" &&
    requestUrl.pathname === "/api/runtime/worker-errors/acknowledge"
  ) {
    const payload = await safeReadJsonBody(request);
    const ids = Array.isArray((payload as { ids?: unknown }).ids)
      ? (payload as { ids: string[] }).ids
      : undefined;
    writeJson(response, 200, {
      ok: true,
      result: acknowledgeWorkerJobFailures?.(ids) ?? null,
    });
    broadcast();
    return;
  }

  writeJson(response, 404, { ok: false, error: "not_found" });
}

function writeJson(
  response: http.ServerResponse,
  status: number,
  payload: unknown,
): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

async function safeReadJsonBody(
  request: http.IncomingMessage,
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;

  try {
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;

      if (size > 64 * 1024) {
        return {};
      }

      chunks.push(buffer);
    }

    return chunks.length > 0
      ? (JSON.parse(Buffer.concat(chunks).toString("utf-8")) as unknown)
      : {};
  } catch {
    return {};
  }
}
