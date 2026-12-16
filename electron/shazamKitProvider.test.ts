import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  recognizeShazamKitOnce,
  shazamKitProviderStatus,
} from "./shazamKitProvider";

const originalHelperPath = process.env.SHAZAMKIT_HELPER_PATH;
const originalAppService = process.env.SHAZAMKIT_APP_SERVICE_ENABLED;
let tempRoot = "";

describe("shazamKitProviderStatus", () => {
  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-shazamkit-"));
    delete process.env.SHAZAMKIT_APP_SERVICE_ENABLED;
    delete process.env.SHAZAMKIT_HELPER_PATH;
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { force: true, recursive: true });
    restoreEnv("SHAZAMKIT_HELPER_PATH", originalHelperPath);
    restoreEnv("SHAZAMKIT_APP_SERVICE_ENABLED", originalAppService);
  });

  it("allows an installed helper to test an unverified App Service", () => {
    const helperPath = path.join(tempRoot, "vj-shazamkit-helper");
    fs.writeFileSync(helperPath, "");
    process.env.SHAZAMKIT_HELPER_PATH = helperPath;

    const status = shazamKitProviderStatus();

    expect(status.helperInstalled).toBe(true);
    expect(status.appServiceConfigured).toBe(false);
    expect(status.appServiceStatusSource).toBe("unknown");
    expect(status.appServiceStatus).toBe("unknown");
    expect(status.canAttemptRecognition).toBe(process.platform === "darwin");
    expect(status.configured).toBe(process.platform === "darwin");
    expect(status.requiredAppService).toBe("ShazamKit");
  });

  it("marks ShazamKit configured after local App Service confirmation", () => {
    const helperPath = path.join(tempRoot, "vj-shazamkit-helper");
    fs.writeFileSync(helperPath, "");
    process.env.SHAZAMKIT_APP_SERVICE_ENABLED = "1";
    process.env.SHAZAMKIT_HELPER_PATH = helperPath;

    const status = shazamKitProviderStatus();

    expect(status.appServiceStatusSource).toBe("env");
    expect(status.appServiceStatus).toBe("configured");
    expect(status.configured).toBe(process.platform === "darwin");
    expect(status.mode).toBe(
      process.platform === "darwin" ? "native-helper" : "unsupported-platform",
    );
  });

  it("maps Apple error 202 to App Service setup", async () => {
    const helperPath = path.join(tempRoot, "vj-shazamkit-helper");
    fs.writeFileSync(
      helperPath,
      [
        "#!/bin/sh",
        'echo \'{"type":"error","message":"com.apple.ShazamKit error 202"}\'',
      ].join("\n"),
      { mode: 0o755 },
    );
    process.env.SHAZAMKIT_APP_SERVICE_ENABLED = "1";
    process.env.SHAZAMKIT_HELPER_PATH = helperPath;

    const result = await recognizeShazamKitOnce(8);

    expect(result).toMatchObject({
      error: "shazamkit_app_service_required",
      ok: false,
      status: {
        appServiceStatus: "not-configured",
        appServiceStatusSource: "runtime",
        canAttemptRecognition: true,
        configured: false,
      },
    });
  });

  it("maps Apple error 202 from no-match events to App Service setup", async () => {
    const helperPath = path.join(tempRoot, "vj-shazamkit-helper");
    fs.writeFileSync(
      helperPath,
      [
        "#!/bin/sh",
        'echo \'{"type":"no-match","error":"The operation could not be completed. (com.apple.ShazamKit error 202.)"}\'',
      ].join("\n"),
      { mode: 0o755 },
    );
    process.env.SHAZAMKIT_APP_SERVICE_ENABLED = "1";
    process.env.SHAZAMKIT_HELPER_PATH = helperPath;

    const result = await recognizeShazamKitOnce(8);

    expect(result).toMatchObject({
      error: "shazamkit_app_service_required",
      ok: false,
      status: {
        appServiceStatus: "not-configured",
        appServiceStatusSource: "runtime",
        canAttemptRecognition: true,
        configured: false,
      },
    });
  });
});

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
    return;
  }

  process.env[key] = value;
}
