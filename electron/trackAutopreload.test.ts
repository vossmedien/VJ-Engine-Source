import { describe, expect, it } from "vitest";
import {
  shouldStartTrackAutopreload,
  trackAutopreloadRequestFromEnv,
} from "./trackAutopreload";

describe("trackAutopreloadRequestFromEnv", () => {
  it("keeps network discovery disabled by default", () => {
    expect(trackAutopreloadRequestFromEnv({})).toMatchObject({
      aiPresetIds: ["club"],
      aiSeconds: 8,
      confirmedCost: false,
      discoveryMaxDownloads: 3,
      discoveryMaxDurationSeconds: 420,
      discoveryMinDurationSeconds: 45,
      discoveryMinQualityScore: 0.35,
      discoveryPerQueryLimit: 4,
      discoveryProviders: ["youtube"],
      discoveryRejectTags: [
        "static",
        "visualizer",
        "slideshow",
        "image",
        "photo",
      ],
      discoveryTargetCount: 1,
      includeAi: false,
      includeDiscovery: false,
      maxTracks: 5,
      mock: true,
      useWebMetadata: false,
    });
  });

  it("enables discovery only after an explicit opt-in", () => {
    const request = trackAutopreloadRequestFromEnv({
      VJ_ENGINE_TRACK_PREGEN_DISCOVERY: "1",
    });

    expect(request.includeDiscovery).toBe(true);
    expect(shouldStartTrackAutopreload(request)).toBe(true);
  });

  it("enables paid AI only after explicit confirmation", () => {
    expect(
      trackAutopreloadRequestFromEnv({
        VJ_ENGINE_TRACK_PREGEN_AI_CONFIRMED: "1",
        VJ_ENGINE_TRACK_PREGEN_INCLUDE_AI: "1",
        VJ_ENGINE_TRACK_PREGEN_AI_PRESETS: "club,retro",
        VJ_ENGINE_TRACK_PREGEN_AI_SECONDS: "12",
        VJ_ENGINE_TRACK_PREGEN_MAX_DOWNLOADS: "3",
        VJ_ENGINE_TRACK_PREGEN_MIN_QUALITY_SCORE: "0.7",
        VJ_ENGINE_TRACK_PREGEN_MAX_TRACKS: "8",
        VJ_ENGINE_TRACK_PREGEN_PROVIDERS: "youtube,pexels",
        VJ_ENGINE_TRACK_PREGEN_TARGET_COUNT: "4",
        VJ_ENGINE_TRACK_PREGEN_WEB_METADATA: "1",
      }),
    ).toMatchObject({
      aiPresetIds: ["club", "retro"],
      aiSeconds: 12,
      confirmedCost: true,
      discoveryMaxDownloads: 3,
      discoveryMinQualityScore: 0.7,
      discoveryProviders: ["youtube", "pexels"],
      discoveryTargetCount: 4,
      includeAi: true,
      maxTracks: 8,
      mock: false,
      useWebMetadata: true,
    });
  });

  it("disables automatic starts when discovery is off and AI is unconfirmed", () => {
    const request = trackAutopreloadRequestFromEnv({
      VJ_ENGINE_TRACK_PREGEN_AI_CONFIRMED: "0",
      VJ_ENGINE_TRACK_PREGEN_DISCOVERY: "0",
      VJ_ENGINE_TRACK_PREGEN_INCLUDE_AI: "1",
    });

    expect(request).toMatchObject({
      includeAi: false,
      includeDiscovery: false,
      mock: true,
    });
    expect(shouldStartTrackAutopreload(request)).toBe(false);
    expect(
      shouldStartTrackAutopreload({
        includeAi: true,
        includeDiscovery: false,
      }),
    ).toBe(true);
  });
});
