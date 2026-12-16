export function parseSystemAudioLiveSmokeArgs(argv) {
  const parsed = {
    audioDurationSeconds: 24,
    beatTimeoutMs: 18_000,
    clipCount: 3,
    clipDurationSeconds: 4,
    expectedBpm: 120,
    keepData: false,
    maxBpmError: 3,
    minConfidence: 0.6,
    outputScreenshot: "outputs/smokes/system-audio-live-output.png",
    pollMs: 100,
    reportJson: "outputs/smokes/system-audio-live.report.json",
    requiredStableSamples: 3,
    requiredAutomaticSwitches: 2,
    stabilityHoldMs: 1200,
    startupTimeoutMs: 20_000,
    stopTimeoutMs: 5000,
    switchIntervalBeats: 4,
    switchTimeoutMs: 14_000,
    uiScreenshot: "outputs/smokes/system-audio-live.png",
    volume: 0.2,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--") {
      continue;
    } else if (arg === "--keep-data") {
      parsed.keepData = true;
    } else if (arg === "--report-json") {
      parsed.reportJson = String(argv[++index] ?? parsed.reportJson);
    } else if (arg === "--volume") {
      parsed.volume = boundedNumber(argv[++index], 0.01, 1, parsed.volume);
    } else if (arg === "--beat-timeout-ms") {
      parsed.beatTimeoutMs = boundedInt(
        argv[++index],
        5000,
        120_000,
        parsed.beatTimeoutMs,
      );
    } else if (arg === "--ui-screenshot") {
      parsed.uiScreenshot = String(argv[++index] ?? parsed.uiScreenshot);
    } else if (arg === "--output-screenshot") {
      parsed.outputScreenshot = String(
        argv[++index] ?? parsed.outputScreenshot,
      );
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return parsed;
}

function boundedInt(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number)
    ? Math.min(max, Math.max(min, Math.floor(number)))
    : fallback;
}

function boundedNumber(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number)
    ? Math.min(max, Math.max(min, number))
    : fallback;
}
