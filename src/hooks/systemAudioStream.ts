export type CapturePermissionStatus = {
  microphone: string;
  screen: string;
};

const SYSTEM_AUDIO_DEVICE_PATTERNS = [
  "background music",
  "blackhole",
  "loopback audio",
  "soundflower",
  "vb-cable",
  "virtual audio",
];

export async function openBrowserSystemAudioStream(
  unavailableMessage: string,
): Promise<MediaStream> {
  if (navigator.mediaDevices.getDisplayMedia) {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        audio: true,
        video: {
          width: { ideal: 16, max: 64 },
          height: { ideal: 16, max: 64 },
          frameRate: { ideal: 1, max: 1 },
        },
      });

      if (stream.getAudioTracks().length > 0) {
        return stream;
      }

      stopMediaStream(stream);
    } catch (error) {
      const fallbackStream = await openVirtualSystemAudioStream();

      if (fallbackStream) {
        return fallbackStream;
      }

      throw error;
    }
  }

  const fallbackStream = await openVirtualSystemAudioStream();

  if (fallbackStream) {
    return fallbackStream;
  }

  throw new Error(unavailableMessage);
}

export async function openVirtualSystemAudioStream(): Promise<MediaStream | null> {
  if (!navigator.mediaDevices?.enumerateDevices) {
    return null;
  }

  const mediaDevices = await navigator.mediaDevices.enumerateDevices();
  const systemDevice = findSystemAudioInputDevice(mediaDevices);

  if (!systemDevice) {
    return null;
  }

  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: { exact: systemDevice.deviceId },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    video: false,
  });
}

export function findSystemAudioInputDevice(
  mediaDevices: MediaDeviceInfo[],
): MediaDeviceInfo | null {
  return (
    mediaDevices.find((device) => {
      if (device.kind !== "audioinput") {
        return false;
      }

      const label = device.label.toLowerCase();
      return SYSTEM_AUDIO_DEVICE_PATTERNS.some((pattern) =>
        label.includes(pattern),
      );
    }) ?? null
  );
}

export async function readCapturePermissionStatus(): Promise<CapturePermissionStatus | null> {
  try {
    return (await window.vjEngine?.getCapturePermissionStatus()) ?? null;
  } catch {
    return null;
  }
}

export function isBlockedCapturePermission(
  status: string | undefined,
): boolean {
  return status === "denied" || status === "restricted";
}

function stopMediaStream(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop());
}
