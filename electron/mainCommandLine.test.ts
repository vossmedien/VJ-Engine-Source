import { describe, expect, it, vi } from "vitest";
import { configureMainCommandLine } from "./mainCommandLine";

describe("configureMainCommandLine", () => {
  it("uses Chromium's native frame pacing", () => {
    const appendSwitch = vi.fn();

    configureMainCommandLine({
      commandLine: { appendSwitch },
    } as never);

    expect(appendSwitch).toHaveBeenCalledWith(
      "autoplay-policy",
      "no-user-gesture-required",
    );
    expect(appendSwitch).toHaveBeenCalledWith(
      "enable-usermedia-screen-capturing",
    );
    expect(appendSwitch).not.toHaveBeenCalledWith(
      "disable-background-timer-throttling",
    );
    expect(appendSwitch).not.toHaveBeenCalledWith(
      "disable-backgrounding-occluded-windows",
    );
    expect(appendSwitch).not.toHaveBeenCalledWith(
      "disable-renderer-backgrounding",
    );
    expect(appendSwitch).not.toHaveBeenCalledWith("disable-frame-rate-limit");
    expect(appendSwitch).not.toHaveBeenCalledWith("disable-gpu-vsync");
  });
});
