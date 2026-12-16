import fs from "node:fs";
import type http from "node:http";
import { safeReadJsonBody, writeJson } from "./remoteHttpUtils";
import type { RemoteServerOptions } from "./remoteServerTypes";
import { streamFile } from "./remoteStaticFiles";
import { hasRemoteToken } from "./remoteTokenAuth";

export async function handleRemoteOpsApi(input: {
  request: http.IncomingMessage;
  response: http.ServerResponse;
  requestUrl: URL;
  options: RemoteServerOptions;
  broadcast: () => void;
}): Promise<void> {
  const { request, response, requestUrl, options, broadcast } = input;
  if (!hasRemoteToken(request, requestUrl, options.token)) {
    writeJson(response, 401, { ok: false, error: "unauthorized" });
    return;
  }
  if (
    request.method === "GET" &&
    requestUrl.pathname === "/api/providers/status"
  ) {
    writeJson(response, 200, {
      ok: true,
      providers: options.getProviderOpsStatus?.() ?? [],
    });
    return;
  }
  if (request.method === "GET" && requestUrl.pathname === "/api/curator/runs") {
    writeJson(response, 200, {
      ok: true,
      runs: options.listCuratorRuns?.() ?? [],
    });
    return;
  }
  if (
    request.method === "POST" &&
    requestUrl.pathname === "/api/curator/runs"
  ) {
    const payload = await safeReadJsonBody(request);
    writeJson(response, 202, {
      ok: true,
      run: options.startCuratorRun?.(payload) ?? null,
    });
    broadcast();
    return;
  }
  const curatorMatch = requestUrl.pathname.match(
    /^\/api\/curator\/runs\/([a-zA-Z0-9_-]{3,96})(\/cancel)?$/,
  );
  if (request.method === "GET" && curatorMatch && !curatorMatch[2]) {
    writeJson(response, 200, {
      ok: true,
      run: options.getCuratorRun?.(curatorMatch[1]) ?? null,
    });
    return;
  }
  if (request.method === "POST" && curatorMatch?.[2]) {
    writeJson(response, 200, {
      ok: true,
      run: options.cancelCuratorRun?.(curatorMatch[1]) ?? null,
    });
    broadcast();
    return;
  }
  if (
    request.method === "GET" &&
    requestUrl.pathname === "/api/ai-video/reference-images"
  ) {
    writeJson(response, 200, {
      ok: true,
      images: options.listAiReferenceImages?.() ?? [],
    });
    return;
  }
  if (
    request.method === "POST" &&
    requestUrl.pathname === "/api/ai-video/reference-images"
  ) {
    const result = await options.receiveAiReferenceImage?.(requestUrl, request);
    if (!result) {
      writeJson(response, 503, { ok: false, error: "ai_refs_unavailable" });
      return;
    }
    writeJson(response, result.status, result.payload);
    broadcast();
    return;
  }
  const referenceFileMatch = requestUrl.pathname.match(
    /^\/api\/ai-video\/reference-images\/([a-zA-Z0-9_-]{3,96})\/file$/,
  );
  if (request.method === "GET" && referenceFileMatch) {
    const image = options.getAiReferenceImageFile?.(referenceFileMatch[1]);
    if (!image || !fs.existsSync(image.filePath)) {
      writeJson(response, 404, { ok: false, error: "not_found" });
      return;
    }
    response.setHeader("content-type", image.mimeType);
    streamFile(request, response, image.filePath);
    return;
  }
  if (
    request.method === "GET" &&
    requestUrl.pathname === "/api/ai-video/jobs"
  ) {
    writeJson(response, 200, {
      ok: true,
      budget: options.getAiVideoBudget?.() ?? null,
      jobs: options.listAiVideoJobs?.() ?? [],
    });
    return;
  }
  if (
    request.method === "POST" &&
    requestUrl.pathname === "/api/ai-video/jobs"
  ) {
    const payload = await safeReadJsonBody(request);
    writeJson(response, 202, {
      ok: true,
      job: options.startAiVideoJob?.(payload) ?? null,
    });
    broadcast();
    return;
  }
  const aiJobMatch = requestUrl.pathname.match(
    /^\/api\/ai-video\/jobs\/([a-zA-Z0-9_-]{3,96})(\/cancel)?$/,
  );
  if (request.method === "GET" && aiJobMatch && !aiJobMatch[2]) {
    writeJson(response, 200, {
      ok: true,
      job: options.getAiVideoJob?.(aiJobMatch[1]) ?? null,
    });
    return;
  }
  if (request.method === "POST" && aiJobMatch?.[2]) {
    writeJson(response, 200, {
      ok: true,
      job: options.cancelAiVideoJob?.(aiJobMatch[1]) ?? null,
    });
    broadcast();
    return;
  }
  if (
    request.method === "GET" &&
    requestUrl.pathname === "/api/event-mode/runs"
  ) {
    writeJson(response, 200, {
      ok: true,
      runs: options.listEventModeRuns?.() ?? [],
    });
    return;
  }
  if (
    request.method === "POST" &&
    requestUrl.pathname === "/api/event-mode/runs"
  ) {
    const payload = await safeReadJsonBody(request);
    writeJson(response, 202, {
      ok: true,
      run: options.startEventModeRun?.(payload) ?? null,
    });
    broadcast();
    return;
  }
  const eventRunMatch = requestUrl.pathname.match(
    /^\/api\/event-mode\/runs\/([a-zA-Z0-9_-]{3,96})(\/cancel)?$/,
  );
  if (request.method === "GET" && eventRunMatch && !eventRunMatch[2]) {
    writeJson(response, 200, {
      ok: true,
      run: options.getEventModeRun?.(eventRunMatch[1]) ?? null,
    });
    return;
  }
  if (request.method === "POST" && eventRunMatch?.[2]) {
    writeJson(response, 200, {
      ok: true,
      run: options.cancelEventModeRun?.(eventRunMatch[1]) ?? null,
    });
    broadcast();
    return;
  }
  writeJson(response, 404, { ok: false, error: "not_found" });
}
