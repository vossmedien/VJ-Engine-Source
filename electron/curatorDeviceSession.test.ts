import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CuratorDeviceSessionStore,
  normalizeCuratorBaseUrl,
  type SecureStorageAdapter,
} from "./curatorDeviceSession";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true });
});

function secureStorage(): SecureStorageAdapter {
  return {
    decryptString: (value) =>
      Buffer.from(value.toString(), "base64").toString(),
    encryptString: (value) =>
      Buffer.from(Buffer.from(value).toString("base64")),
    isEncryptionAvailable: () => true,
  };
}

describe("CuratorDeviceSessionStore", () => {
  it("persists only encrypted refresh and state tokens", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-curator-session-"));
    roots.push(root);
    const store = new CuratorDeviceSessionStore(
      root,
      secureStorage(),
      "https://curator.example.test",
    );
    const connection = store.beginConnection();
    store.saveTokens({
      accessToken: "a".repeat(40),
      accessTokenExpiresAt: "2030-01-01T00:00:00.000Z",
      refreshToken: "refresh-secret-token-value-that-is-long",
      tokenType: "Bearer",
      clientKind: "vj-engine",
      scopes: ["event-sets:read", "event-preparations:write"],
    });
    const raw = fs.readFileSync(path.join(root, "curator-device.json"), "utf8");
    expect(raw).not.toContain("refresh-secret-token-value-that-is-long");
    expect(raw).not.toContain("a".repeat(40));
    expect(store.restore()).toMatchObject({
      deviceId: connection.identity.deviceId,
      refreshToken: "refresh-secret-token-value-that-is-long",
    });
    expect(
      fs.statSync(path.join(root, "curator-device.json")).mode & 0o777,
    ).toBe(0o600);
  });

  it("refuses plaintext fallback when secure storage is unavailable", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-curator-session-"));
    roots.push(root);
    const store = new CuratorDeviceSessionStore(root, {
      ...secureStorage(),
      isEncryptionAvailable: () => false,
    });
    expect(() => store.beginConnection()).toThrow(
      "secure_device_storage_unavailable",
    );
  });

  it("allows HTTPS and explicit loopback HTTP only", () => {
    expect(normalizeCuratorBaseUrl("https://example.test/path")).toBe(
      "https://example.test",
    );
    expect(normalizeCuratorBaseUrl("http://127.0.0.1:3333")).toBe(
      "http://127.0.0.1:3333",
    );
    expect(() => normalizeCuratorBaseUrl("http://example.test")).toThrow(
      "curator_url_must_use_https",
    );
  });
});
