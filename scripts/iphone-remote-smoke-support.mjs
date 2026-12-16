import path from "node:path";

export function parseIphoneRemoteSmokeArgs(argv, root) {
  const parsed = {
    deviceName: "Servusla",
    reportJson: path.join(
      root,
      "outputs/smokes/iphone-remote-physical-webdriver.report.json",
    ),
    screenshot: path.join(
      root,
      "outputs/smokes/iphone-remote-physical-webdriver.png",
    ),
    pairingGraceMs: 8_000,
    appReadyTimeoutMs: 30_000,
    sessionTimeoutMs: 30_000,
    uploadTimeoutMs: 120_000,
    uiTimeoutMs: 20_000,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    const next = argv[index + 1];

    if (value === "--device" && next) {
      parsed.deviceName = next;
      index += 1;
    } else if (value === "--report-json" && next) {
      parsed.reportJson = path.resolve(next);
      index += 1;
    } else if (value === "--screenshot" && next) {
      parsed.screenshot = path.resolve(next);
      index += 1;
    } else if (value === "--pairing-grace-ms" && next) {
      parsed.pairingGraceMs = Math.max(0, Number(next) || 0);
      index += 1;
    } else if (value === "--app-ready-timeout-ms" && next) {
      parsed.appReadyTimeoutMs = Math.max(10_000, Number(next) || 30_000);
      index += 1;
    } else if (value === "--upload-timeout-ms" && next) {
      parsed.uploadTimeoutMs = Math.max(10_000, Number(next) || 120_000);
      index += 1;
    }
  }

  return parsed;
}
