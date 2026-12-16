import { describe, expect, it, vi } from "vitest";
import { waitForPlaylistCount } from "./iphone-smoke-waits.mjs";

describe("physical iPhone smoke waits", () => {
  it("survives a transient status failure while upload ingest continues", async () => {
    const readStatus = vi
      .fn()
      .mockRejectedValueOnce(new Error("This operation was aborted"))
      .mockResolvedValueOnce({
        playerState: { playlist: [{ id: "uploaded" }] },
      });

    await expect(
      waitForPlaylistCount({
        minimum: 1,
        readStatus,
        timeoutMs: 1000,
        wait: async () => undefined,
      }),
    ).resolves.toEqual({
      playerState: { playlist: [{ id: "uploaded" }] },
    });
    expect(readStatus).toHaveBeenCalledTimes(2);
  });

  it("reports the last transient failure after the total timeout", async () => {
    let currentTime = 0;

    await expect(
      waitForPlaylistCount({
        minimum: 2,
        now: () => currentTime,
        readStatus: async () => {
          throw new Error("fetch failed");
        },
        timeoutMs: 20,
        wait: async (milliseconds) => {
          currentTime += milliseconds;
        },
      }),
    ).rejects.toThrow(
      "VJ Engine playlist did not reach 2 clips (fetch failed)",
    );
  });
});
