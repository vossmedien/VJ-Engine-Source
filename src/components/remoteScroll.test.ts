import { describe, expect, it, vi } from "vitest";
import { resetRemoteScrollPosition } from "./remoteScroll";

describe("resetRemoteScrollPosition", () => {
  it("resets the remote viewport on the next animation frame", () => {
    const scrollTo = vi.fn();
    const requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });

    resetRemoteScrollPosition({ requestAnimationFrame, scrollTo });

    expect(requestAnimationFrame).toHaveBeenCalledOnce();
    expect(scrollTo).toHaveBeenCalledWith({
      behavior: "auto",
      left: 0,
      top: 0,
    });
  });

  it("falls back to an immediate reset without animation frames", () => {
    const scrollTo = vi.fn();

    resetRemoteScrollPosition({ scrollTo });

    expect(scrollTo).toHaveBeenCalledWith({
      behavior: "auto",
      left: 0,
      top: 0,
    });
  });
});
