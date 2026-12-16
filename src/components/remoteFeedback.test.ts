import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import type { PlayerState } from "../lib/player";
import {
  remoteCommandFeedback,
  remoteCommandPendingKey,
} from "./remoteFeedback";

describe("remote feedback", () => {
  it("describes toggle commands from current player state", () => {
    expect(
      remoteCommandFeedback(de, { command: "toggle-playing" }, {
        playing: true,
        controls: { blackout: false },
      } as PlayerState),
    ).toBe("Pause aktiviert.");

    expect(
      remoteCommandFeedback(de, { command: "toggle-blackout" }, {
        playing: true,
        controls: { blackout: false },
      } as PlayerState),
    ).toBe("Blackout aktiviert.");
  });

  it("suppresses slider commands to avoid noisy remote feedback", () => {
    expect(
      remoteCommandFeedback(de, { command: "set-energy", value: 0.8 }, null),
    ).toBeNull();
    expect(
      remoteCommandFeedback(
        de,
        { command: "set-visual-offset", value: -35 },
        null,
      ),
    ).toBeNull();
  });

  it("shows clear operation feedback for queue and provider actions", () => {
    expect(remoteCommandFeedback(de, { command: "queue-next" }, null)).toBe(
      "Video als Nächstes eingereiht.",
    );
    expect(
      remoteCommandFeedback(
        de,
        { command: "remove-clips", clipIds: ["a", "b"] },
        null,
      ),
    ).toBe("2 Clips wurden aus der Wiedergabeliste entfernt.");
    expect(
      remoteCommandFeedback(
        de,
        { command: "set-provider-enabled", enabled: false },
        null,
      ),
    ).toBe("Provider deaktiviert.");
    expect(remoteCommandFeedback(de, { command: "reset-session" }, null)).toBe(
      de.queue.newSessionToastDetail,
    );
  });

  it("builds scoped pending keys and skips slider noise", () => {
    expect(remoteCommandPendingKey({ command: "next" })).toBe("next");
    expect(
      remoteCommandPendingKey({ command: "queue-next", clipId: "clip-a" }),
    ).toBe("queue-next:clip-a");
    expect(
      remoteCommandPendingKey({
        command: "reorder-clip",
        clipId: "clip-a",
        beforeClipId: "clip-b",
      }),
    ).toBe("reorder-clip:clip-a");
    expect(
      remoteCommandPendingKey({ command: "set-party-mode", mode: "safe" }),
    ).toBe("set-party-mode:safe");
    expect(remoteCommandPendingKey({ command: "set-energy", value: 0.3 })).toBe(
      null,
    );
  });
});
