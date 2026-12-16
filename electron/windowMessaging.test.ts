import { describe, expect, it, vi } from "vitest";
import { sendToWindow } from "./windowMessaging";

describe("window messaging", () => {
  it("sends messages to a live renderer", () => {
    const send = vi.fn<(channel: string, ...payload: unknown[]) => void>();
    const window = fakeWindow({ send });

    sendToWindow(window, "player:state", { ok: true });

    expect(send).toHaveBeenCalledWith("player:state", { ok: true });
  });

  it("skips destroyed windows and web contents", () => {
    const send = vi.fn<(channel: string, ...payload: unknown[]) => void>();

    sendToWindow(fakeWindow({ destroyed: true, send }), "player:state");
    sendToWindow(
      fakeWindow({ webContentsDestroyed: true, send }),
      "player:state",
    );
    sendToWindow(
      fakeWindow({ webContentsCrashed: true, send }),
      "player:state",
    );

    expect(send).not.toHaveBeenCalled();
  });

  it("swallows renderer disposal races during send", () => {
    const send = vi.fn<(channel: string, ...payload: unknown[]) => void>(() => {
      throw new Error("Render frame was disposed");
    });

    expect(() =>
      sendToWindow(fakeWindow({ send }), "system-audio:frame"),
    ).not.toThrow();
    expect(send).toHaveBeenCalledWith("system-audio:frame");
  });
});

function fakeWindow({
  destroyed = false,
  send = vi.fn<(channel: string, ...payload: unknown[]) => void>(),
  webContentsCrashed = false,
  webContentsDestroyed = false,
}: {
  destroyed?: boolean;
  send?: (channel: string, ...payload: unknown[]) => void;
  webContentsCrashed?: boolean;
  webContentsDestroyed?: boolean;
}) {
  return {
    isDestroyed: () => destroyed,
    webContents: {
      isCrashed: () => webContentsCrashed,
      isDestroyed: () => webContentsDestroyed,
      send,
    },
  };
}
