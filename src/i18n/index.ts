import { de } from "./de";
import { en } from "./en";
import type { Locale, Messages } from "./types";

export type { Locale, Messages };

export const messages: Record<Locale, Messages> = {
  de,
  en,
};

const STORAGE_KEY = "vj-engine.locale";

export function readInitialLocale(): Locale {
  const urlLocale = readLocaleFromUrl();

  if (urlLocale) {
    persistLocale(urlLocale);
    return urlLocale;
  }

  const storedLocale = localStorage.getItem(STORAGE_KEY);

  if (isLocale(storedLocale)) {
    return storedLocale;
  }

  const browserLocale = navigator.language.toLowerCase();
  return browserLocale.startsWith("en") ? "en" : "de";
}

export function persistLocale(locale: Locale): void {
  localStorage.setItem(STORAGE_KEY, locale);
}

export function isLocale(value: unknown): value is Locale {
  return value === "de" || value === "en";
}

function readLocaleFromUrl(): Locale | null {
  try {
    const locale = new URLSearchParams(window.location.search).get("locale");

    return isLocale(locale) ? locale : null;
  } catch {
    return null;
  }
}

export function formatMessage(
  template: string,
  values: Record<string, string | number>,
): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key)
      ? String(values[key])
      : match,
  );
}

export function translateRuntimeText(
  value: string | null | undefined,
  activeMessages: Messages,
): string {
  if (!value) {
    return "";
  }

  const runtimeText = activeMessages.runtimeText;
  const exactTranslations: Record<string, string> = {
    "Audio engine idle.": runtimeText.audioEngineIdle,
    "Audio engine stopped.": runtimeText.audioEngineStopped,
    "Beat onset detected.": runtimeText.beatOnsetDetected,
    "MediaDevices API is not available in this environment.":
      runtimeText.mediaDevicesUnavailable,
    "Could not enumerate audio devices.":
      runtimeText.enumerateAudioDevicesFailed,
    "Live audio capture is not available in this environment.":
      runtimeText.liveAudioUnavailable,
    "Web Audio API is not available in this environment.":
      runtimeText.webAudioUnavailable,
    "Requesting audio input permission.": runtimeText.requestingAudioPermission,
    "Live audio capture running.": runtimeText.liveAudioRunning,
    "System audio capture is not available in this environment.":
      runtimeText.systemAudioUnavailable,
    "Requesting system audio permission.":
      runtimeText.requestingSystemAudioPermission,
    "System audio capture running.": runtimeText.systemAudioRunning,
    "Audio input permission denied.": runtimeText.audioInputPermissionDenied,
    "System audio permission denied.": runtimeText.systemAudioPermissionDenied,
    "System audio permission still pending.":
      runtimeText.systemAudioPermissionPending,
    "System audio capture has no signal.": runtimeText.systemAudioNoSignal,
    "Virtual system audio input has no signal.":
      runtimeText.systemAudioVirtualNoSignal,
    "Native system audio helper failed.": runtimeText.nativeSystemAudioFailed,
    "Native system audio helper stalled during CoreAudio setup.":
      runtimeText.nativeSystemAudioStalled,
    "Native system audio helper exited.": runtimeText.nativeSystemAudioExited,
    "Simulator running at 124 BPM.": runtimeText.simulatorRunning,
    "Tap again to estimate BPM.": runtimeText.tapAgain,
    "Cannot lock BPM without a valid tempo.": runtimeText.bpmLockUnavailable,
    "BPM lock released.": runtimeText.bpmLockReleased,
    "Player state initialized with demo clips.": runtimeText.playerInitialized,
    "Player state initialized.": runtimeText.playerInitialized,
    "Playback started.": runtimeText.playbackStarted,
    "Playback paused.": runtimeText.playbackPaused,
    "No playable clips available.": runtimeText.noPlayableClips,
    "Output window opened.": runtimeText.outputWindowOpened,
    "Output window closed.": runtimeText.outputWindowClosed,
    "Beat scheduler armed.": runtimeText.schedulerArmed,
    "Beat scheduler disabled.": runtimeText.schedulerDisabled,
    "Beat scheduler settings updated.": runtimeText.schedulerSettingsUpdated,
    "Beat scheduler waiting for clock.": runtimeText.schedulerWaiting,
    "Low confidence fallback: effects softened, auto-switch held.":
      runtimeText.schedulerLowConfidence,
    "Scheduler could not find a playable clip.":
      runtimeText.schedulerNoPlayableClip,
    "Browser blocked or failed video playback.":
      runtimeText.browserVideoBlocked,
  };

  if (exactTranslations[value]) {
    return exactTranslations[value];
  }

  const parsedTranslation = translateParameterizedRuntimeText(
    value,
    activeMessages,
  );

  return parsedTranslation ?? value;
}

function translateParameterizedRuntimeText(
  value: string,
  activeMessages: Messages,
): string | null {
  const runtimeText = activeMessages.runtimeText;
  const matchers: Array<{
    pattern: RegExp;
    build: (match: RegExpMatchArray) => string;
  }> = [
    {
      pattern: /^Could not enumerate audio devices: (.+)$/,
      build: (match) =>
        formatMessage(runtimeText.enumerateAudioDevicesFailedWithError, {
          error: match[1],
        }),
    },
    {
      pattern: /^Audio Input (\d+)$/,
      build: (match) =>
        formatMessage(runtimeText.genericAudioInput, { index: match[1] }),
    },
    {
      pattern: /^Tap tempo ([0-9.]+) BPM\.$/,
      build: (match) => formatMessage(runtimeText.tapTempo, { bpm: match[1] }),
    },
    {
      pattern: /^BPM locked at ([0-9.]+)\.$/,
      build: (match) =>
        formatMessage(runtimeText.bpmLockedAt, { bpm: match[1] }),
    },
    {
      pattern: /^Visual offset set to (-?\d+)ms\.$/,
      build: (match) =>
        formatMessage(runtimeText.visualOffsetSet, { offset: match[1] }),
    },
    {
      pattern: /^Unknown clip ignored: (.+)$/,
      build: (match) =>
        formatMessage(runtimeText.unknownClipIgnored, { clipId: match[1] }),
    },
    {
      pattern: /^Selected clip (.+)\.$/,
      build: (match) =>
        formatMessage(runtimeText.selectedClip, { clipId: match[1] }),
    },
    {
      pattern: /^Cannot assign unknown clip: (.+)$/,
      build: (match) =>
        formatMessage(runtimeText.cannotAssignUnknownClip, {
          clipId: match[1],
        }),
    },
    {
      pattern: /^Loaded (.+) into Layer ([AB])\.$/,
      build: (match) =>
        formatMessage(runtimeText.loadedIntoLayer, {
          clipId: match[1],
          layer: match[2],
        }),
    },
    {
      pattern: /^Advanced to (.+) on Layer ([AB])\.$/,
      build: (match) =>
        formatMessage(runtimeText.advancedToLayer, {
          title: match[1],
          layer: match[2],
        }),
    },
    {
      pattern: /^Layer ([AB]) failed: (.+)$/,
      build: (match) =>
        formatMessage(runtimeText.layerFailed, {
          layer: match[1],
          message: translateRuntimeText(match[2], activeMessages),
        }),
    },
    {
      pattern: /^Quantized ([0-9]+)-beat switch\.$/,
      build: (match) =>
        formatMessage(runtimeText.schedulerQuantizedSwitch, {
          beats: match[1],
        }),
    },
    {
      pattern: /^Scheduler switched to (.+) on beat ([0-9]+)\.$/,
      build: (match) =>
        formatMessage(runtimeText.schedulerSwitchedToBeat, {
          title: match[1],
          beat: match[2],
        }),
    },
    {
      pattern: /^Could not load (.+)\.$/,
      build: (match) =>
        formatMessage(runtimeText.clipLoadFailed, { title: match[1] }),
    },
  ];

  for (const matcher of matchers) {
    const match = value.match(matcher.pattern);

    if (match) {
      return matcher.build(match);
    }
  }

  return null;
}
