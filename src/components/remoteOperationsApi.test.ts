import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cancelRemoteOperation,
  cancelRemoteOperations,
  remoteOperationCancelNotice,
} from "./remoteOperationsApi";
import { de } from "../i18n/de";
import type { OperationActivityItem } from "./operationActivity";

describe("remote operations api", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("cancels upload operations with the upload token", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            session: {
              id: "upload_1",
              expiresAt: "2026-07-04T10:30:00.000Z",
              files: [
                {
                  createdAt: "2026-07-04T10:00:00.000Z",
                  id: "file_1",
                  name: "phone.mov",
                  playNext: true,
                  sizeBytes: 1024,
                  status: "cancelled",
                },
              ],
            },
          }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await cancelRemoteOperation(
      fakeOperation({
        id: "file_1",
        kind: "upload",
        uploadSessionId: "upload_1",
        uploadToken: "upload-token",
      }),
      "remote-token",
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/uploads/upload_1/files/file_1/cancel?uploadToken=upload-token",
      { method: "POST" },
    );
    expect(result.file?.status).toBe("cancelled");
    expect(remoteOperationCancelNotice(de, [result])).toBe(
      "Gestoppte Vorgänge: 1.",
    );
  });

  it("cancels upload operations with the remote token as fallback", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            session: {
              id: "upload_1",
              expiresAt: "2026-07-04T10:30:00.000Z",
              files: [
                {
                  createdAt: "2026-07-04T10:00:00.000Z",
                  id: "file_1",
                  name: "phone.mov",
                  playNext: true,
                  sizeBytes: 1024,
                  status: "cancelled",
                },
              ],
            },
          }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await cancelRemoteOperation(
      fakeOperation({
        id: "file_1",
        kind: "upload",
        uploadSessionId: "upload_1",
      }),
      "remote-token",
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/uploads/upload_1/files/file_1/cancel?token=remote-token",
      { method: "POST" },
    );
    expect(result.file?.status).toBe("cancelled");
  });

  it("cancels ai operations with the remote token", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ ok: true, job: { status: "cancelled" } }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await cancelRemoteOperation(
      fakeOperation({ id: "ai_1", kind: "ai" }),
      "remote-token",
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/ai-video/jobs/ai_1/cancel?token=remote-token",
      { method: "POST" },
    );
  });

  it("cancels discovery runs with the remote token", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ ok: true, run: { status: "cancelled" } }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await cancelRemoteOperation(
      fakeOperation({ id: "curator_1", kind: "discovery" }),
      "remote-token",
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/curator/runs/curator_1/cancel?token=remote-token",
      { method: "POST" },
    );
  });

  it("cancels autopilot runs with the remote token", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ ok: true, run: { status: "cancelled" } }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await cancelRemoteOperation(
      fakeOperation({ id: "event_1", kind: "autopilot" }),
      "remote-token",
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/event-mode/runs/event_1/cancel?token=remote-token",
      { method: "POST" },
    );
  });

  it("cancels track pregeneration runs with the remote token", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ ok: true, run: { status: "cancelled" } }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await cancelRemoteOperation(
      fakeOperation({
        id: "trackpre_1",
        kind: "autopilot",
        operationType: "track-pregeneration",
      }),
      "remote-token",
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/track-pregeneration/runs/trackpre_1/cancel?token=remote-token",
      { method: "POST" },
    );
  });

  it("cancels autopilot refill runs as curator runs", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ ok: true, run: { status: "cancelled" } }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await cancelRemoteOperation(
      fakeOperation({
        id: "curator_refill",
        kind: "autopilot",
        operationType: "set-autopilot-continuation",
      }),
      "remote-token",
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/curator/runs/curator_refill/cancel?token=remote-token",
      { method: "POST" },
    );
  });

  it("cancels all active operation types", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ ok: true, run: { status: "cancelled" } }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const results = await cancelRemoteOperations(
      [
        fakeOperation({ id: "curator_1", kind: "discovery" }),
        fakeOperation({ id: "event_1", kind: "autopilot" }),
      ],
      "remote-token",
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(2);
    expect(remoteOperationCancelNotice(de, results)).toBe(
      "Gestoppte Vorgänge: 2.",
    );
  });

  it("keeps successful cancel-all results when one operation already finished", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: true, run: { status: "cancelled" } }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: false, error: "not_cancellable" })),
      );
    vi.stubGlobal("fetch", fetchMock);

    const results = await cancelRemoteOperations(
      [
        fakeOperation({ id: "curator_1", kind: "discovery" }),
        fakeOperation({ id: "event_1", kind: "autopilot" }),
      ],
      "remote-token",
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(1);
    expect(remoteOperationCancelNotice(de, results)).toBe(
      "Gestoppte Vorgänge: 1.",
    );
  });
});

function fakeOperation(
  overrides: Partial<OperationActivityItem> = {},
): OperationActivityItem {
  return {
    createdAt: "2026-07-04T10:00:00.000Z",
    detail: "YouTube",
    id: "operation-1",
    kind: "discovery",
    status: "running",
    title: de.operations.tabDiscovery,
    ...overrides,
  };
}
