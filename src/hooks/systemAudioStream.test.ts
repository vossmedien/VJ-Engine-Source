import { describe, expect, it } from "vitest";
import {
  findSystemAudioInputDevice,
  isBlockedCapturePermission,
} from "./systemAudioStream";

describe("systemAudioStream", () => {
  it("finds virtual system audio inputs by label", () => {
    expect(
      findSystemAudioInputDevice([
        mediaDevice({ label: "MacBook Pro Microphone" }),
        mediaDevice({ deviceId: "bgm", label: "Background Music (Virtual)" }),
      ])?.deviceId,
    ).toBe("bgm");
  });

  it("does not treat output devices as virtual audio inputs", () => {
    expect(
      findSystemAudioInputDevice([
        mediaDevice({
          deviceId: "out",
          kind: "audiooutput",
          label: "BlackHole 2ch",
        }),
      ]),
    ).toBeNull();
  });

  it("marks denied and restricted capture permissions as blocked", () => {
    expect(isBlockedCapturePermission("denied")).toBe(true);
    expect(isBlockedCapturePermission("restricted")).toBe(true);
    expect(isBlockedCapturePermission("granted")).toBe(false);
  });
});

function mediaDevice(overrides: Partial<MediaDeviceInfo>): MediaDeviceInfo {
  return {
    deviceId: "device",
    groupId: "group",
    kind: "audioinput",
    label: "Device",
    toJSON: () => ({}),
    ...overrides,
  };
}
