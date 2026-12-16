import { describe, expect, it, vi } from "vitest";

describe("live track ShazamKit check", () => {
  it("allows the native recognition window to exceed the default HTTP timeout", async () => {
    const helper = await loadHelper();
    const target = { baseUrl: "http://127.0.0.1:5188", token: "token" };
    const postJson = vi.fn().mockResolvedValue({
      result: { ok: true, track: { title: "Recognized Track" } },
    });

    await expect(helper.recognizeShazamKit(target, postJson)).resolves.toEqual({
      result: { ok: true, track: { title: "Recognized Track" } },
    });
    expect(postJson).toHaveBeenCalledWith(
      target,
      "/api/track-sources/shazamkit/recognize-once",
      {},
      35_000,
    );
    expect(helper.shazamKitRecognitionTimeoutMs).toBeGreaterThan(25_000);
  });
});

async function loadHelper(): Promise<{
  recognizeShazamKit: (
    target: { baseUrl: string; token: string },
    postJson: (...args: unknown[]) => Promise<unknown>,
  ) => Promise<unknown>;
  shazamKitRecognitionTimeoutMs: number;
}> {
  // @ts-expect-error The live-check support module intentionally remains ESM.
  return import("../scripts/live-track-check-shazam.mjs");
}
