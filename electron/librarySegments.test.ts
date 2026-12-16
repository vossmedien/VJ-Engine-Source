import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadLibraryPlaylist } from "./library";
import {
  insertAsset,
  seedDatabase,
  seedProxy,
  tagAsset,
} from "./librarySegmentsTestFixtures";

const temporaryRoots: string[] = [];

describe("library autoplay segments", () => {
  afterEach(() => {
    for (const root of temporaryRoots.splice(0)) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("expands long assets into capped autoplay segments", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-segments-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);

    seedDatabase(path.join(root, "library.sqlite3"), proxyPath);

    const assetLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const autoplayLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: true,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });

    expect(assetLibrary.clips).toHaveLength(3);
    expect(assetLibrary.clips[0].id).toBe("asset_long_party");
    expect(assetLibrary.clips[0].durationSeconds).toBe(240);
    expect(assetLibrary.clips[0].fps).toBe(23.976);
    expect(assetLibrary.clips[1].id).toBe("asset_unsegmented_upload");
    expect(assetLibrary.clips[1].durationSeconds).toBe(660);
    expect(autoplayLibrary.clips).toHaveLength(3);
    expect(autoplayLibrary.status.readyCount).toBe(3);
    expect(autoplayLibrary.clips.map((clip) => clip.assetId)).toEqual([
      "asset_long_party",
      "asset_unsegmented_upload",
      "asset_second_party",
    ]);
    expect(autoplayLibrary.clips.map((clip) => clip.durationSeconds)).toEqual([
      45, 45, 45,
    ]);
    expect(autoplayLibrary.clips[0]).toMatchObject({
      id: "asset_long_party:seg:window_seg_002",
      fps: 23.976,
      segmentId: "window_seg_002",
      segmentStartSeconds: 24,
      segmentEndSeconds: 69,
      segmentAnchor: "scene",
      segmentMotion: 0.18,
      segmentScore: 0.95,
      title: "Long Party Video · 0:24-1:09",
    });
    expect(autoplayLibrary.clips[1]).toMatchObject({
      id: "asset_unsegmented_upload:seg:auto_window_1",
      assetDurationSeconds: 660,
      durationSeconds: 45,
      segmentStartSeconds: 73.8,
      segmentEndSeconds: 118.8,
      title: "Unsegmented Upload · 1:14-1:59",
    });
    expect(autoplayLibrary.clips[2]).toMatchObject({
      id: "asset_second_party:seg:window_second_seg_001",
      segmentStartSeconds: 8,
      segmentEndSeconds: 53,
      segmentAnchor: "scene",
      segmentMotion: 0.13,
      segmentScore: 0.9,
      title: "Second Party Video · 0:08-0:53",
    });
  });

  it("uses nominal proxy fps before the effective-fps fallback", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-nominal-fps-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);

    const legacyLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    expect(
      legacyLibrary.clips.find((clip) => clip.id === "asset_long_party")?.fps,
    ).toBe(23.976);
    expect(
      legacyLibrary.clips.find((clip) => clip.id === "asset_long_party"),
    ).not.toHaveProperty("proxyFrameRateMode");

    insertAsset(databasePath, {
      fps: 60,
      id: "asset_nominal_sixty",
      metadata: {
        effective_fps: 49.667,
        proxy_frame_rate: 60,
        proxy_frame_rate_mode: "cfr",
        proxy_sha256: "a".repeat(64),
        scene_cut_count: 8,
      },
      motion: 0.12,
      providerId: "uploads",
      qualityScore: 0.95,
      title: "Nominal 60 FPS Proxy",
    });
    insertAsset(databasePath, {
      fps: 120,
      id: "asset_high_fps_proxy",
      metadata: {
        effective_fps: 49.667,
        proxy_frame_rate: 60,
        proxy_frame_rate_mode: "cfr",
        proxy_sha256: "b".repeat(64),
        scene_cut_count: 8,
      },
      motion: 0.12,
      providerId: "uploads",
      qualityScore: 0.94,
      title: "High FPS Proxy",
    });

    const library = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });

    expect(
      library.clips.find((clip) => clip.id === "asset_nominal_sixty")?.fps,
    ).toBe(60);
    expect(
      library.clips.find((clip) => clip.id === "asset_nominal_sixty"),
    ).toMatchObject({
      proxyFrameRateMode: "cfr",
      proxySha256: "a".repeat(64),
    });
    expect(
      library.clips.find((clip) => clip.id === "asset_high_fps_proxy")?.fps,
    ).toBe(60);
  });

  it("can expand more long-asset segments for long set autopilot", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-set-segments-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);

    seedDatabase(path.join(root, "library.sqlite3"), proxyPath);

    const autoplayLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: true,
      maxSegmentsPerAsset: 3,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });

    expect(autoplayLibrary.clips.map((clip) => clip.assetId)).toEqual([
      "asset_long_party",
      "asset_unsegmented_upload",
      "asset_second_party",
      "asset_long_party",
      "asset_unsegmented_upload",
      "asset_second_party",
      "asset_long_party",
      "asset_unsegmented_upload",
    ]);
    expect(
      autoplayLibrary.clips.filter(
        (clip) => clip.assetId === "asset_long_party",
      ),
    ).toHaveLength(3);
    expect(
      autoplayLibrary.clips.filter(
        (clip) => clip.assetId === "asset_second_party",
      ),
    ).toHaveLength(2);
    expect(
      autoplayLibrary.clips.filter(
        (clip) => clip.assetId === "asset_unsegmented_upload",
      ),
    ).toHaveLength(3);
  });

  it("hides semantically duplicated AI prompt assets in library results", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-dedupe-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    insertAsset(databasePath, {
      durationSeconds: 8,
      id: "asset_ai_red_ball_plain",
      metadata: {
        provider: {
          id: "ai-google",
          source_url: "ai-google://aivideo_plain",
        },
        scene_cut_count: 6,
      },
      motion: 0.22,
      providerId: "ai-google",
      qualityScore: 0.78,
      title: "AI Crowd in einem Club, ein roter Ball hüpft durch die Menge",
    });
    insertAsset(databasePath, {
      durationSeconds: 8,
      id: "asset_ai_red_ball_styled",
      metadata: {
        provider: {
          id: "ai-google",
          source_url: "ai-google://aivideo_styled",
        },
        scene_cut_count: 6,
      },
      motion: 0.24,
      providerId: "ai-google",
      qualityScore: 0.91,
      title:
        "Crowd in einem Club, ein roter Ball hüpft durch die Menge. " +
        "Style: photorealistic live-action footage. Lighting: club lighting.",
    });

    const assetLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const redBallClips = assetLibrary.clips.filter((clip) =>
      clip.title.includes("roter Ball"),
    );

    expect(redBallClips).toHaveLength(1);
    expect(redBallClips[0].id).toBe("asset_ai_red_ball_styled");
    expect(assetLibrary.status.duplicateCount).toBe(1);

    const autoplayLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });

    expect(
      autoplayLibrary.clips.some((clip) => clip.providerId === "ai-google"),
    ).toBe(false);
  });

  it("does not collapse different assets with the same provider id", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-provider-dedupe-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    insertAsset(databasePath, {
      durationSeconds: 18,
      id: "asset_pexels_unique_a",
      metadata: {
        provider: {
          id: "pexels",
          metadata: { external_id: "100001", title: "Pexels dancer one" },
        },
      },
      motion: 0.2,
      providerId: "pexels",
      qualityScore: 0.91,
      title: "Pexels dancer one",
    });
    insertAsset(databasePath, {
      durationSeconds: 18,
      id: "asset_pexels_unique_b",
      metadata: {
        provider: {
          id: "pexels",
          metadata: { external_id: "100002", title: "Pexels dancer two" },
        },
      },
      motion: 0.2,
      providerId: "pexels",
      qualityScore: 0.9,
      title: "Pexels dancer two",
    });

    const assetLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });

    expect(
      assetLibrary.clips.some((clip) => clip.id === "asset_pexels_unique_a"),
    ).toBe(true);
    expect(
      assetLibrary.clips.some((clip) => clip.id === "asset_pexels_unique_b"),
    ).toBe(true);
  });

  it("collapses near-duplicate stock clips from the same production", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-stock-dedupe-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    insertAsset(databasePath, {
      durationSeconds: 20,
      id: "asset_pexels_halloween_a",
      metadata: {
        provider: {
          id: "pexels",
          metadata: {
            external_id: "34630354",
            photographer: "Pimon Kumsri",
            provider_page:
              "https://www.pexels.com/video/" +
              "energetic-halloween-club-party-with-costumed-dancers-34630354/",
          },
        },
        scene_cut_count: 8,
      },
      motion: 0.2,
      providerId: "pexels",
      qualityScore: 0.8,
      title: "Pexels 34630354 by Pimon Kumsri",
    });
    insertAsset(databasePath, {
      durationSeconds: 19,
      id: "asset_pexels_halloween_b",
      metadata: {
        provider: {
          id: "pexels",
          metadata: {
            external_id: "34630352",
            photographer: "Pimon Kumsri",
            provider_page:
              "https://www.pexels.com/video/" +
              "halloween-party-with-zombie-costumes-and-makeup-34630352/",
          },
        },
        scene_cut_count: 8,
      },
      motion: 0.2,
      providerId: "pexels",
      qualityScore: 0.9,
      title: "Pexels 34630352 by Pimon Kumsri",
    });

    const assetLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const halloweenClips = assetLibrary.clips.filter((clip) =>
      clip.title.includes("Pimon Kumsri"),
    );

    expect(halloweenClips).toHaveLength(1);
    expect(halloweenClips[0].id).toBe("asset_pexels_halloween_b");
    expect(assetLibrary.status.duplicateCount).toBe(1);
  });

  it("marks known visualizer assets for review without deleting them", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-visualizer-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    insertAsset(databasePath, {
      id: "asset_strobe",
      metadata: { scene_cut_count: 80 },
      motion: 0.1,
      providerId: "youtube",
      qualityScore: 0.95,
      title: "Trance | Trippy Strobe Lights | FLASH WARNING!",
    });

    const assetLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const autoplayLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: true,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const visualizer = assetLibrary.clips.find(
      (clip) => clip.id === "asset_strobe",
    );

    expect(visualizer?.tags).toContain("visualizer-strobe");
    expect(visualizer?.tags).toContain("needs-review");
    expect(
      autoplayLibrary.clips.some((clip) => clip.assetId === "asset_strobe"),
    ).toBe(false);
  });

  it("keeps 360-degree and VR videos out of automatic flat output", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-spatial-video-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    insertAsset(databasePath, {
      id: "asset_spatial_video",
      metadata: { scene_cut_count: 20 },
      motion: 0.2,
      providerId: "youtube",
      qualityScore: 0.95,
      title: "SUNSET TECHNO PARTY 360° VIDEO VR",
    });

    const assetLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const autoplayLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: true,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const spatialVideo = assetLibrary.clips.find(
      (clip) => clip.id === "asset_spatial_video",
    );

    expect(spatialVideo?.tags).toContain("unsupported-spatial-video");
    expect(spatialVideo?.tags).toContain("needs-review");
    expect(
      autoplayLibrary.clips.some(
        (clip) => clip.assetId === "asset_spatial_video",
      ),
    ).toBe(false);
  });

  it("allows useful short network clips but keeps tiny loops out", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-short-network-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    insertAsset(databasePath, {
      durationSeconds: 16,
      id: "asset_short_party",
      metadata: { scene_cut_count: 0 },
      motion: 0.12,
      providerId: "pexels",
      qualityScore: 0.8,
      title: "Pexels punk in leather jacket dancing",
    });
    insertAsset(databasePath, {
      durationSeconds: 12,
      id: "asset_tiny_loop",
      metadata: { scene_cut_count: 0 },
      motion: 0.12,
      providerId: "pexels",
      qualityScore: 0.8,
      title: "Pexels tiny party loop",
    });

    const autoplayLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: true,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });

    expect(
      autoplayLibrary.clips.some(
        (clip) => clip.assetId === "asset_short_party",
      ),
    ).toBe(true);
    expect(
      autoplayLibrary.clips.some((clip) => clip.assetId === "asset_tiny_loop"),
    ).toBe(false);
  });

  it("hides review warnings after a clip was accepted by the user", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-review-accepted-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    insertAsset(databasePath, {
      id: "asset_accepted_strobe",
      metadata: { scene_cut_count: 80 },
      motion: 0.1,
      providerId: "youtube",
      qualityScore: 0.95,
      title: "Trance | Trippy Strobe Lights | FLASH WARNING!",
    });
    tagAsset(databasePath, "asset_accepted_strobe", "user-accepted");

    const assetLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const autoplayLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: true,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const accepted = assetLibrary.clips.find(
      (clip) => clip.id === "asset_accepted_strobe",
    );

    expect(accepted?.tags).toContain("user-accepted");
    expect(accepted?.tags).not.toContain("visualizer-strobe");
    expect(accepted?.tags).not.toContain("needs-review");
    expect(
      autoplayLibrary.clips.some(
        (clip) => clip.assetId === "asset_accepted_strobe",
      ),
    ).toBe(true);
  });

  it("marks lighting-controller assets for review and skips autoplay", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-lightshow-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    insertAsset(databasePath, {
      id: "asset_madrix",
      metadata: { scene_cut_count: 30 },
      motion: 0.12,
      providerId: "youtube",
      qualityScore: 0.88,
      title:
        "MADRIX basic and professional @ Wonderland Maidstone, UK in FullHD 1080p",
    });

    const assetLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const autoplayLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: true,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const lightshow = assetLibrary.clips.find(
      (clip) => clip.id === "asset_madrix",
    );

    expect(lightshow?.tags).toContain("visualizer-strobe");
    expect(lightshow?.tags).toContain("needs-review");
    expect(
      autoplayLibrary.clips.some((clip) => clip.assetId === "asset_madrix"),
    ).toBe(false);
  });

  it("marks tutorial and audio-help assets for review and skips autoplay", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-tutorial-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    insertAsset(databasePath, {
      id: "asset_audio_tutorial",
      metadata: { scene_cut_count: 26 },
      motion: 0.11,
      providerId: "youtube",
      qualityScore: 0.83,
      title: "This is how I record perfect audio at live music shows",
    });

    const assetLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const autoplayLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: true,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const tutorial = assetLibrary.clips.find(
      (clip) => clip.id === "asset_audio_tutorial",
    );

    expect(tutorial?.tags).toContain("visualizer-strobe");
    expect(tutorial?.tags).toContain("needs-review");
    expect(
      autoplayLibrary.clips.some(
        (clip) => clip.assetId === "asset_audio_tutorial",
      ),
    ).toBe(false);
  });

  it("marks low-motion text-heavy montage assets for review", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-montage-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    insertAsset(databasePath, {
      id: "asset_montage",
      metadata: { analysis: { text_risk: 0.42 }, scene_cut_count: 9 },
      motion: 0.037,
      providerId: "youtube",
      qualityScore: 0.72,
      title: "Industrial Dance Video vol .15",
    });

    const assetLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const autoplayLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: true,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const montage = assetLibrary.clips.find(
      (clip) => clip.id === "asset_montage",
    );

    expect(montage?.tags).toContain("slideshow-montage");
    expect(montage?.tags).toContain("needs-review");
    expect(
      autoplayLibrary.clips.some((clip) => clip.assetId === "asset_montage"),
    ).toBe(false);
  });

  it("keeps tagged low-motion assets when analysis proves real motion", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-low-motion-safe-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    insertAsset(databasePath, {
      id: "asset_real_crowd",
      metadata: { scene_cut_count: 14 },
      motion: 0.12,
      providerId: "youtube",
      qualityScore: 0.86,
      title: "Warehouse Club Crowd Dancing Full HD",
    });
    tagAsset(databasePath, "asset_real_crowd", "low-motion");

    const autoplayLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: true,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });

    expect(
      autoplayLibrary.clips.some((clip) => clip.assetId === "asset_real_crowd"),
    ).toBe(true);
  });

  it("marks stock-footage YouTube assets for review", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-stock-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    insertAsset(databasePath, {
      id: "asset_stock",
      metadata: {
        provider: {
          metadata: {
            title: "Hip Hop Rap Concert Crowd - Free 4K Stock Footage",
          },
        },
        scene_cut_count: 8,
      },
      motion: 0.09,
      providerId: "youtube",
      qualityScore: 0.74,
      title: "Hip Hop Rap Concert Crowd - Free 4K Stock Footage",
    });

    const assetLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const autoplayLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: true,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const stock = assetLibrary.clips.find((clip) => clip.id === "asset_stock");

    expect(stock?.tags).toContain("stock-footage");
    expect(stock?.tags).toContain("needs-review");
    expect(
      autoplayLibrary.clips.some((clip) => clip.assetId === "asset_stock"),
    ).toBe(false);
  });

  it("marks scenic off-theme provider assets for review", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-off-theme-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    insertAsset(databasePath, {
      id: "asset_ocean",
      metadata: {
        provider: {
          metadata: "sea coast waves mallorca spain aerial view nature ocean",
        },
        scene_cut_count: 8,
      },
      motion: 0.09,
      providerId: "pixabay",
      qualityScore: 0.76,
      title: "Sea coast drone footage",
    });
    tagAsset(databasePath, "asset_ocean", "party-ready");
    insertAsset(databasePath, {
      id: "asset_leopard",
      metadata: {
        provider: {
          metadata: "leopard mammal carnivorous feline zoo animal wildlife",
        },
        scene_cut_count: 6,
      },
      motion: 0.08,
      providerId: "pixabay",
      qualityScore: 0.7,
      title: "Pixabay leopard wildlife nature footage",
    });
    tagAsset(databasePath, "asset_leopard", "party-ready");
    insertAsset(databasePath, {
      id: "asset_club_drone",
      metadata: { scene_cut_count: 8 },
      motion: 0.09,
      providerId: "pixabay",
      qualityScore: 0.75,
      title: "Club crowd dancing drone footage",
    });

    const assetLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const autoplayLibrary = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: true,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    const ocean = assetLibrary.clips.find((clip) => clip.id === "asset_ocean");
    const leopard = assetLibrary.clips.find(
      (clip) => clip.id === "asset_leopard",
    );

    expect(ocean?.tags).toContain("off-theme");
    expect(ocean?.tags).toContain("needs-review");
    expect(leopard?.tags).toContain("off-theme");
    expect(leopard?.tags).toContain("needs-review");
    expect(
      autoplayLibrary.clips.some((clip) => clip.assetId === "asset_ocean"),
    ).toBe(false);
    expect(
      autoplayLibrary.clips.some((clip) => clip.assetId === "asset_leopard"),
    ).toBe(false);
    expect(
      autoplayLibrary.clips.some((clip) => clip.assetId === "asset_club_drone"),
    ).toBe(true);
  });
});
