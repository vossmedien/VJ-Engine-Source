import type http from "node:http";
import { safeReadJsonBody, writeJson } from "./remoteHttpUtils";

export type RemoteTrackProviderApiOptions = {
  request: http.IncomingMessage;
  response: http.ServerResponse;
  requestUrl: URL;
  hasValidToken: () => boolean;
  getTrackProviderStatus?: () => Promise<unknown>;
  importTrackSetlist?: (payload: unknown) => Promise<unknown>;
  clearTrackSetlist?: () => Promise<unknown> | unknown;
  setActiveTrackSetlist?: (payload: unknown) => Promise<unknown>;
  selectTrackSource?: (payload: unknown) => Promise<unknown>;
  recognizeWithShazamKit?: () => Promise<unknown>;
  broadcast: () => void;
};

export async function handleTrackProviderApiRequest({
  broadcast,
  clearTrackSetlist,
  getTrackProviderStatus,
  hasValidToken,
  importTrackSetlist,
  recognizeWithShazamKit,
  request,
  requestUrl,
  response,
  setActiveTrackSetlist,
  selectTrackSource,
}: RemoteTrackProviderApiOptions): Promise<void> {
  if (!hasValidToken()) {
    writeJson(response, 401, { ok: false, error: "unauthorized" });
    return;
  }

  if (
    request.method === "GET" &&
    requestUrl.pathname === "/api/track-sources/status"
  ) {
    writeJson(response, 200, {
      ok: true,
      status: (await getTrackProviderStatus?.()) ?? null,
    });
    return;
  }

  if (
    request.method === "POST" &&
    requestUrl.pathname === "/api/track-sources/selection"
  ) {
    const result = await selectTrackSource?.(await safeReadJsonBody(request));
    writeJson(response, 200, { ok: true, result });
    broadcast();
    return;
  }

  if (
    request.method === "POST" &&
    requestUrl.pathname === "/api/track-sources/shazamkit/recognize-once"
  ) {
    writeJson(response, 200, {
      ok: true,
      result: await recognizeWithShazamKit?.(),
    });
    broadcast();
    return;
  }

  if (
    request.method === "POST" &&
    requestUrl.pathname === "/api/track-sources/manual-setlist/active"
  ) {
    const result = await setActiveTrackSetlist?.(
      await safeReadJsonBody(request),
    );
    writeJson(response, 200, { ok: true, result });
    broadcast();
    return;
  }

  if (
    request.method === "POST" &&
    requestUrl.pathname === "/api/track-sources/manual-setlist"
  ) {
    const result = await importTrackSetlist?.(await safeReadJsonBody(request));
    writeJson(response, 200, { ok: true, result });
    broadcast();
    return;
  }

  if (
    request.method === "DELETE" &&
    requestUrl.pathname === "/api/track-sources/manual-setlist"
  ) {
    writeJson(response, 200, {
      ok: true,
      result: (await clearTrackSetlist?.()) ?? null,
    });
    broadcast();
    return;
  }

  writeJson(response, 404, { ok: false, error: "not_found" });
}
