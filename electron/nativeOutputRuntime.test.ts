import { describe, expect, it } from "vitest";
import { createInitialPlayerState, type MediaClip } from "./playerState";
import {
  buildNativeCadenceLayerStatus,
  buildNativeOutputSnapshot,
  buildNativePrepareCommand,
  nativePreparedStatus,
  nativeOutputEnabledByDefault,
} from "./nativeOutputRuntime";

const clips: MediaClip[] = [
  {
    assetId: "asset-a",
    durationSeconds: 45,
    fps: 23.976,
    id: "clip-a",
    proxyFrameRateMode: "cfr",
    proxySha256: "a".repeat(64),
    segmentEndSeconds: 32,
    segmentStartSeconds: 2,
    source: "provider",
    src: "media://asset-a/proxy",
    title: "Clip A",
  },
  {
    assetId: "asset-b",
    durationSeconds: 20,
    fps: 120,
    id: "clip-b",
    proxyFrameRateMode: "cfr",
    proxySha256: "b".repeat(64),
    source: "provider",
    src: "media://asset-b/proxy",
    title: "Clip B",
  },
];

describe("native output runtime", () => {
  it("pins cadence events to their native decoder phase and event time", () => {
    expect(
      buildNativeCadenceLayerStatus(
        {
          decoderPhase: "transition",
          decodedFramesAvailable: 90,
          elapsedSeconds: 3,
          fps: 59.8,
          layer: "B",
          playing: true,
          proxySha256: "b".repeat(64),
          sourceFrameRateMode: "cfr",
          videoOutputPtsIntervalsMeasured: 88,
          videoOutputPtsGapSemantics:
            "cfr-source-pts-acquisition-gaps-at-display-link",
          videoOutputPtsGapMeasurementValid: true,
          videoOutputFramesAvailable: 90,
          videoOutputCfrFramesSkipped: 1,
        },
        "settled",
        "2026-08-28T12:00:00.000Z",
      ),
    ).toMatchObject({
      cadenceUpdatedAt: "2026-08-28T12:00:00.000Z",
      decodedFramesAvailable: 90,
      decoderPhase: "transition",
      proxySha256: "b".repeat(64),
      sourceFrameRateMode: "cfr",
      videoOutputPtsIntervalsMeasured: 88,
      videoOutputPtsGapMeasurementValid: true,
      videoOutputFramesAvailable: 90,
      videoOutputCfrFramesSkipped: 1,
    });
  });

  it("maps deck clips to local AVFoundation snapshots", () => {
    const state = createInitialPlayerState(clips);
    const snapshot = buildNativeOutputSnapshot(
      state,
      (assetId) => `/runtime/${assetId}.mp4`,
    );

    expect(snapshot).toMatchObject({
      crossfade: 0,
      layers: {
        A: {
          endSeconds: 32,
          path: "/runtime/asset-a.mp4",
          proxySha256: "a".repeat(64),
          sourceFrameRate: 23.976,
          sourceFrameRateMode: "cfr",
          startSeconds: 2,
        },
        B: {
          endSeconds: 20,
          path: "/runtime/asset-b.mp4",
          proxySha256: "b".repeat(64),
          sourceFrameRate: 60,
          sourceFrameRateMode: "cfr",
          startSeconds: 0,
        },
      },
      playing: true,
      type: "state",
    });
  });

  it("defaults to native output only on macOS 26 and newer", () => {
    expect(
      nativeOutputEnabledByDefault({
        environment: {},
        platform: "darwin",
        systemVersion: "26.6",
      }),
    ).toBe(true);
    expect(
      nativeOutputEnabledByDefault({
        environment: {},
        platform: "darwin",
        systemVersion: "15.7",
      }),
    ).toBe(false);
    expect(
      nativeOutputEnabledByDefault({
        environment: { VJ_ENGINE_NATIVE_OUTPUT: "0" },
        platform: "darwin",
        systemVersion: "26.6",
      }),
    ).toBe(false);
  });

  it("prepares only metadata for the planned next local asset", () => {
    expect(
      buildNativePrepareCommand(
        "asset-next",
        (assetId) => `/runtime/${assetId}.mp4`,
      ),
    ).toEqual({ path: "/runtime/asset-next.mp4", type: "prepare" });
    expect(buildNativePrepareCommand(null, () => "/unused.mp4")).toEqual({
      path: null,
      type: "prepare",
    });
  });

  it("reports metadata warmup readiness without exposing a media path", () => {
    expect(
      nativePreparedStatus({
        event: "prepared",
        path: "/private/runtime/next.mp4",
      }),
    ).toEqual({ metadataWarmupReady: true, prepareError: null });
    expect(
      nativePreparedStatus({
        event: "prepare-error",
        message: "unreadable asset",
      }),
    ).toEqual({
      metadataWarmupReady: false,
      prepareError: "unreadable asset",
    });
  });
});
