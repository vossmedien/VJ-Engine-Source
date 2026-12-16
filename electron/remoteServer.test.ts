import { afterEach, describe, expect, it } from "vitest";
import { RemoteServer } from "./remoteServer";
import {
  requestJson,
  unregisterInProcessRemote,
} from "./remoteServerInProcessHarness.testUtils";

describe("RemoteServer library queue commands", () => {
  let remote: RemoteServer | null = null;

  afterEach(async () => {
    unregisterInProcessRemote(remote);
    await remote?.stop();
    remote = null;
  });

  it("exposes library clips and queues a library-only clip next", async () => {
    const runtime = await createRemoteRuntime();
    remote = runtime.remote;

    const status = await requestJson(runtime.statusUrl, "GET");
    expect(status.json.libraryClips).toEqual([clipC]);

    const queued = await requestJson(runtime.commandUrl, "POST", {
      clipId: "clip-c",
      command: "queue-next",
    });

    expect(queued.json.ok).toBe(true);
    expect(runtime.state.playlist.map((clip) => clip.id)).toEqual([
      "clip-a",
      "clip-c",
      "clip-b",
    ]);
  });

  it("plays a library-only clip by adding it to the playlist first", async () => {
    const runtime = await createRemoteRuntime();
    remote = runtime.remote;

    const played = await requestJson(runtime.commandUrl, "POST", {
      clipId: "clip-c",
      command: "play-clip",
    });

    expect(played.json.ok).toBe(true);
    expect(runtime.state.selectedClipId).toBe("clip-c");
    expect(runtime.state.layers.A.clipId).toBe("clip-c");
    expect(runtime.state.playlist.map((clip) => clip.id)).toEqual([
      "clip-a",
      "clip-b",
      "clip-c",
    ]);
  });

  it("removes several playlist clips through the remote command", async () => {
    const runtime = await createRemoteRuntime();
    remote = runtime.remote;

    const removed = await requestJson(runtime.commandUrl, "POST", {
      clipIds: ["clip-a", "clip-b"],
      command: "remove-clips",
    });

    expect(removed.json.ok).toBe(true);
    expect(runtime.state.playlist.map((clip) => clip.id)).toEqual([]);
    expect(runtime.state.selectedClipId).toBeNull();
    expect(runtime.state.layers.A.clipId).toBeNull();
  });

  it("can trigger the real scheduler switch reducer path remotely", async () => {
    const runtime = await createRemoteRuntime();
    remote = runtime.remote;

    const response = await requestJson(runtime.commandUrl, "POST", {
      beatIndex: 24,
      command: "trigger-scheduler-switch",
      nextSwitchBeat: 48,
      reason: "remote smoke",
    });

    expect(response.json.ok).toBe(true);
    expect(runtime.state.lastCommand).toMatchObject({
      beatIndex: 24,
      nextSwitchBeat: 48,
      reason: "remote smoke",
      type: "scheduler-switch",
    });
  });

  it("deduplicates repeated HTTP commands with the same idempotency key", async () => {
    const runtime = await createRemoteRuntime();
    remote = runtime.remote;
    const headers = { "idempotency-key": "output-soak:reset-1" };

    const [first, duplicate] = await Promise.all([
      requestJson(
        runtime.commandUrl,
        "POST",
        { command: "reset-session", marker: "same-payload" },
        headers,
      ),
      requestJson(
        runtime.commandUrl,
        "POST",
        { marker: "same-payload", command: "reset-session" },
        headers,
      ),
    ]);

    expect(
      [first.json.deduplicated, duplicate.json.deduplicated].sort(),
    ).toEqual([false, true]);
    expect(runtime.state.sessionResets).toBe(1);
    expect(first.json.state).toMatchObject({
      remote: { transport: { revision: 1 } },
    });
    expect(duplicate.json.state).toMatchObject({
      remote: { transport: { revision: 1 } },
    });
  });

  it("rejects an idempotency key reused for another command", async () => {
    const runtime = await createRemoteRuntime();
    remote = runtime.remote;
    const headers = { "idempotency-key": "output-soak:conflict-1" };

    await requestJson(
      runtime.commandUrl,
      "POST",
      { command: "reset-session" },
      headers,
    );
    const conflict = await requestJson(
      runtime.commandUrl,
      "POST",
      { command: "refresh-library" },
      headers,
    );

    expect(conflict.status).toBe(409);
    expect(conflict.json).toMatchObject({
      error: "idempotency_key_conflict",
      ok: false,
    });
    expect(runtime.state.sessionResets).toBe(1);
  });

  it("updates shuffle through the remote command API", async () => {
    const runtime = await createRemoteRuntime();
    remote = runtime.remote;

    const response = await requestJson(runtime.commandUrl, "POST", {
      command: "set-shuffle-enabled",
      enabled: true,
    });

    expect(response.json.ok).toBe(true);
    expect(runtime.state.lastCommand).toMatchObject({
      settings: { shuffle: true },
      type: "set-scheduler-settings",
    });

    const offResponse = await requestJson(runtime.commandUrl, "POST", {
      command: "set-shuffle-enabled",
      enabled: false,
    });

    expect(offResponse.json.ok).toBe(true);
    expect(runtime.state.lastCommand).toMatchObject({
      settings: { shuffle: false },
      type: "set-scheduler-settings",
    });
  });

  it("updates only supported scheduler intervals through the remote API", async () => {
    const runtime = await createRemoteRuntime();
    remote = runtime.remote;

    const response = await requestJson(runtime.commandUrl, "POST", {
      command: "set-switch-interval",
      value: 16,
    });

    expect(response.status).toBe(200);
    expect(runtime.state.lastCommand).toMatchObject({
      settings: { intervalBeats: 16 },
      type: "set-scheduler-settings",
    });

    const rejected = await requestJson(runtime.commandUrl, "POST", {
      command: "set-switch-interval",
      value: 12,
    });

    expect(rejected.status).toBe(400);
    expect(rejected.json).toMatchObject({
      error: "invalid_switch_interval",
      ok: false,
    });
  });

  it("allows local renderer origins for token-protected API reads", async () => {
    const runtime = await createRemoteRuntime();
    remote = runtime.remote;

    const response = await requestJson(runtime.statusUrl, "GET", undefined, {
      Origin: "http://127.0.0.1:5173",
    });
    const preflight = await requestJson(
      runtime.statusUrl,
      "OPTIONS",
      undefined,
      {
        "Access-Control-Request-Method": "GET",
        Origin: "http://127.0.0.1:5173",
      },
    );

    expect(response.status).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBe(
      "http://127.0.0.1:5173",
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe(
      "http://127.0.0.1:5173",
    );
  });

  it("imports and clears a manual setlist through the track provider API", async () => {
    const imports: unknown[] = [];
    const runtime = await createRemoteRuntime(
      {},
      {
        clearTrackSetlist: () => ({ ok: true }),
        importTrackSetlist: (payload) => {
          imports.push(payload);
          return Promise.resolve({ ok: true, imported: 1 });
        },
      },
    );
    remote = runtime.remote;

    const imported = await requestJson(runtime.setlistUrl, "POST", {
      text: "DJ Test - Manual Track",
    });
    const cleared = await requestJson(runtime.setlistUrl, "DELETE");

    expect(imported.json).toMatchObject({
      ok: true,
      result: { imported: 1, ok: true },
    });
    expect(cleared.json).toMatchObject({
      ok: true,
      result: { ok: true },
    });
    expect(imports).toEqual([{ text: "DJ Test - Manual Track" }]);
  });

  it("updates the active manual setlist track through the API", async () => {
    const activePayloads: unknown[] = [];
    const runtime = await createRemoteRuntime(
      {},
      {
        setActiveTrackSetlist: (payload) => {
          activePayloads.push(payload);
          return Promise.resolve({
            ok: true,
            status: {
              activeIndex: 1,
              activeTrack: { title: "Second Track" },
            },
          });
        },
      },
    );
    remote = runtime.remote;

    const response = await requestJson(runtime.setlistActiveUrl, "POST", {
      index: 1,
    });

    expect(response.json).toMatchObject({
      ok: true,
      result: {
        ok: true,
        status: {
          activeIndex: 1,
          activeTrack: { title: "Second Track" },
        },
      },
    });
    expect(activePayloads).toEqual([{ index: 1 }]);
  });

  it("starts and cancels track pregeneration runs", async () => {
    const runtime = await createRemoteRuntime(
      {},
      {
        cancelTrackPregenerationRun: (id) => ({ id, status: "cancelled" }),
        getTrackPregenerationRun: (id) => ({ id, status: "running" }),
        listTrackPregenerationRuns: () => [{ id: "trackpre_one" }],
        startTrackPregenerationRun: async () => ({
          id: "trackpre_one",
          status: "running",
        }),
      },
    );
    remote = runtime.remote;

    const started = await requestJson(runtime.pregenerationRunsUrl, "POST", {
      includeAi: true,
    });
    const listed = await requestJson(runtime.pregenerationRunsUrl, "GET");
    const cancelled = await requestJson(
      `${runtime.pregenerationRunBaseUrl}/trackpre_one/cancel?token=test-token`,
      "POST",
    );

    expect(started.json).toMatchObject({
      ok: true,
      run: { id: "trackpre_one", status: "running" },
    });
    expect(listed.json).toMatchObject({
      ok: true,
      runs: [{ id: "trackpre_one" }],
    });
    expect(cancelled.json).toMatchObject({
      ok: true,
      run: { id: "trackpre_one", status: "cancelled" },
    });
  });

  it("applies a normalized scheduler track context", async () => {
    const runtime = await createRemoteRuntime();
    remote = runtime.remote;

    const applied = await requestJson(runtime.commandUrl, "POST", {
      command: "set-track-context",
      context: {
        artist: "DJ Test",
        bpm: 128.4,
        genre: "Techno",
        id: "context-current",
        searchTerm: "techno crowd dancer club footage",
        title: "Current Track",
      },
    });

    expect(applied.json.ok).toBe(true);
    expect(runtime.state.trackContext).toEqual({
      artist: "DJ Test",
      bpm: 128.4,
      genre: "Techno",
      id: "context-current",
      searchTerm: "techno crowd dancer club footage",
      title: "Current Track",
    });
  });

  it("runs one ShazamKit recognition through the track provider API", async () => {
    const runtime = await createRemoteRuntime(
      {},
      {
        recognizeWithShazamKit: async () => ({
          ok: true,
          track: {
            artists: ["DJ Test"],
            id: "shazamkit:track-one",
            providerId: "shazamkit",
            source: "recognized",
            title: "Recognized Track",
          },
        }),
      },
    );
    remote = runtime.remote;

    const recognized = await requestJson(runtime.shazamRecognizeUrl, "POST");

    expect(recognized.json).toMatchObject({
      ok: true,
      result: {
        ok: true,
        track: { id: "shazamkit:track-one", title: "Recognized Track" },
      },
    });
  });

  it("queues a playback segment for long library assets", async () => {
    const runtime = await createRemoteRuntime(
      {},
      {
        libraryClips: [longAsset],
        playbackClipForAsset: (assetId) =>
          assetId === "asset-long" ? longPlaybackSegment : null,
      },
    );
    remote = runtime.remote;

    const queued = await requestJson(runtime.commandUrl, "POST", {
      clipId: "asset-long",
      command: "queue-next",
    });

    expect(queued.json.ok).toBe(true);
    expect(runtime.state.playlist.map((clip) => clip.id)).toEqual([
      "clip-a",
      "asset-long:seg:auto_window_1",
      "clip-b",
    ]);
    expect(runtime.state.playlist[1]).toMatchObject({
      assetId: "asset-long",
      durationSeconds: 45,
    });
  });

  it("queues an existing asset segment next without a duplicate", async () => {
    const runtime = await createRemoteRuntime(
      {
        playlist: [clipA, clipB, longPlaybackSegment],
      },
      {
        libraryClips: [longAsset],
        playbackClipForAsset: (assetId) =>
          assetId === "asset-long" ? longPlaybackSegment : null,
      },
    );
    remote = runtime.remote;

    const queued = await requestJson(runtime.commandUrl, "POST", {
      clipId: "asset-long",
      command: "queue-next",
    });

    expect(queued.json.ok).toBe(true);
    expect(runtime.state.playlist.map((clip) => clip.id)).toEqual([
      "clip-a",
      "asset-long:seg:auto_window_1",
      "clip-b",
    ]);
    expect(
      runtime.state.playlist.filter(
        (clip) => clip.id === "asset-long:seg:auto_window_1",
      ),
    ).toHaveLength(1);
  });

  it("queues an existing AI prompt duplicate next without a duplicate", async () => {
    const runtime = await createRemoteRuntime(
      {
        playlist: [clipA, clipB, existingAiSegment],
      },
      {
        libraryClips: [duplicateAiLibraryClip],
      },
    );
    remote = runtime.remote;

    const queued = await requestJson(runtime.commandUrl, "POST", {
      clipId: "asset-ai-new",
      command: "queue-next",
    });

    expect(queued.json.ok).toBe(true);
    expect(runtime.state.playlist.map((clip) => clip.id)).toEqual([
      "clip-a",
      "asset-ai-old:seg:0000",
      "clip-b",
    ]);
    expect(
      runtime.state.playlist.some((clip) => clip.id === "asset-ai-new"),
    ).toBe(false);
  });

  it("plays a playback segment for long library assets", async () => {
    const runtime = await createRemoteRuntime(
      {},
      {
        libraryClips: [longAsset],
        playbackClipForAsset: (assetId) =>
          assetId === "asset-long" ? longPlaybackSegment : null,
      },
    );
    remote = runtime.remote;

    const played = await requestJson(runtime.commandUrl, "POST", {
      clipId: "asset-long",
      command: "play-clip",
    });

    expect(played.json.ok).toBe(true);
    expect(runtime.state.selectedClipId).toBe("asset-long:seg:auto_window_1");
    expect(runtime.state.layers.A.clipId).toBe("asset-long:seg:auto_window_1");
    expect(runtime.state.playlist.at(-1)).toMatchObject({
      assetId: "asset-long",
      durationSeconds: 45,
    });
  });

  it("removes a deleted library asset from the playlist immediately", async () => {
    const runtime = await createRemoteRuntime();
    remote = runtime.remote;

    const deleted = await requestJson(runtime.commandUrl, "POST", {
      assetId: "clip-b",
      command: "delete-library-asset",
    });

    expect(deleted.json.ok).toBe(true);
    expect(runtime.state.playlist.map((clip) => clip.id)).toEqual(["clip-a"]);
    expect(runtime.state.selectedClipId).toBe("clip-a");
  });

  it("removes all playlist segments for a deleted library asset", async () => {
    const runtime = await createRemoteRuntime({
      playlist: [
        clipA,
        {
          assetId: "asset-video",
          id: "asset-video_seg_0000",
          source: "provider",
          title: "Video 0",
        },
        {
          assetId: "asset-video",
          id: "asset-video_seg_0001",
          source: "provider",
          title: "Video 1",
        },
        clipB,
      ],
      selectedClipId: "asset-video_seg_0000",
    });
    remote = runtime.remote;

    const deleted = await requestJson(runtime.commandUrl, "POST", {
      assetId: "asset-video",
      command: "delete-library-asset",
    });

    expect(deleted.json.ok).toBe(true);
    expect(runtime.state.playlist.map((clip) => clip.id)).toEqual([
      "clip-a",
      "clip-b",
    ]);
    expect(runtime.state.selectedClipId).toBe("clip-a");
    expect(runtime.state.layers.A.clipId).toBe("clip-a");
  });

  it("resets the playback session through the remote command", async () => {
    const runtime = await createRemoteRuntime();
    remote = runtime.remote;

    const reset = await requestJson(runtime.commandUrl, "POST", {
      command: "reset-session",
    });

    expect(reset.json.ok).toBe(true);
    expect(runtime.state.playlist).toEqual([]);
    expect(runtime.state.selectedClipId).toBeNull();
    expect(runtime.state.sessionResets).toBe(1);
  });

  it("lists and cancels upload sessions with the remote token", async () => {
    const runtime = await createRemoteRuntime();
    remote = runtime.remote;

    const sessions = await requestJson(runtime.uploadSessionsUrl, "GET");
    expect(sessions.status).toBe(200);
    expect(sessions.json.sessions).toEqual([
      {
        expiresAt: "2026-07-04T10:30:00.000Z",
        files: [
          {
            createdAt: "2026-07-04T10:00:00.000Z",
            id: "file_1",
            name: "phone.mov",
            playNext: true,
            sizeBytes: 1024,
            status: "processing",
          },
        ],
        id: "upload_1",
      },
    ]);

    const cancelled = await requestJson(runtime.uploadCancelUrl, "POST");
    expect(cancelled.status).toBe(200);
    expect(runtime.state.uploadCancelled).toBe("upload_1/file_1");
  });
});

import {
  clipA,
  clipB,
  clipC,
  createRemoteRuntime,
  duplicateAiLibraryClip,
  existingAiSegment,
  longAsset,
  longPlaybackSegment,
} from "./remoteServer.testFixtures";
