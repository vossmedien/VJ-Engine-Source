import type http from "node:http";
import { safeReadJsonBody, writeJson } from "./remoteHttpUtils";

export type RemoteTrackPregenerationApiOptions = {
  request: http.IncomingMessage;
  response: http.ServerResponse;
  requestUrl: URL;
  hasValidToken: () => boolean;
  startTrackPregenerationRun?: (payload: unknown) => Promise<unknown>;
  listTrackPregenerationRuns?: () => unknown;
  getTrackPregenerationRun?: (id: string) => unknown;
  cancelTrackPregenerationRun?: (id: string) => unknown;
  broadcast: () => void;
};

export async function handleTrackPregenerationApiRequest({
  broadcast,
  cancelTrackPregenerationRun,
  getTrackPregenerationRun,
  hasValidToken,
  listTrackPregenerationRuns,
  request,
  requestUrl,
  response,
  startTrackPregenerationRun,
}: RemoteTrackPregenerationApiOptions): Promise<void> {
  if (!hasValidToken()) {
    writeJson(response, 401, { ok: false, error: "unauthorized" });
    return;
  }

  if (
    request.method === "GET" &&
    requestUrl.pathname === "/api/track-pregeneration/runs"
  ) {
    writeJson(response, 200, {
      ok: true,
      runs: listTrackPregenerationRuns?.() ?? [],
    });
    return;
  }

  if (
    request.method === "POST" &&
    requestUrl.pathname === "/api/track-pregeneration/runs"
  ) {
    writeJson(response, 202, {
      ok: true,
      run: await startTrackPregenerationRun?.(await safeReadJsonBody(request)),
    });
    broadcast();
    return;
  }

  const match = requestUrl.pathname.match(
    /^\/api\/track-pregeneration\/runs\/([a-zA-Z0-9_-]{3,96})(\/cancel)?$/,
  );

  if (request.method === "GET" && match && !match[2]) {
    writeJson(response, 200, {
      ok: true,
      run: getTrackPregenerationRun?.(match[1]) ?? null,
    });
    return;
  }

  if (request.method === "POST" && match?.[2]) {
    writeJson(response, 200, {
      ok: true,
      run: cancelTrackPregenerationRun?.(match[1]) ?? null,
    });
    broadcast();
    return;
  }

  writeJson(response, 404, { ok: false, error: "not_found" });
}
