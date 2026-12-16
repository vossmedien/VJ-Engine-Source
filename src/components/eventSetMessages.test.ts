import { describe, expect, it } from "vitest";
import { eventSetErrorMessage } from "./eventSetMessages";

describe("eventSetErrorMessage", () => {
  it("localizes recoverable Spotify playback errors", () => {
    expect(eventSetErrorMessage("de", "VJ_SPOTIFY_NO_DEVICE")).toContain(
      "Spotify-Gerät",
    );
    expect(eventSetErrorMessage("en", "VJ_SPOTIFY_RESTRICTED")).toContain(
      "Spotify queue",
    );
    expect(
      eventSetErrorMessage(
        "de",
        "Error invoking remote method: Spotify cannot perform this action in the current playback state.",
      ),
    ).toContain("Spotify-Warteschlange");
    expect(
      eventSetErrorMessage(
        "de",
        "No active Spotify device. Open Spotify and try again.",
      ),
    ).toContain("Spotify-Gerät");
  });

  it("keeps unknown diagnostics visible", () => {
    expect(eventSetErrorMessage("de", "EVENT_SET_UNKNOWN")).toBe(
      "EVENT_SET_UNKNOWN",
    );
  });
});
