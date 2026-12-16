import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DeviceTokenResponse } from "./eventSetContracts";

export interface SecureStorageAdapter {
  decryptString(value: Buffer): string;
  encryptString(value: string): Buffer;
  isEncryptionAvailable(): boolean;
}

interface StoredDeviceSession {
  version: 1;
  baseUrl: string;
  deviceId: string;
  deviceName: string;
  encryptedRefreshToken?: string;
  encryptedPendingState?: string;
  scopes: string[];
  updatedAt: string;
}

export interface DeviceIdentity {
  baseUrl: string;
  deviceId: string;
  deviceName: string;
}

export interface RestoredDeviceSession extends DeviceIdentity {
  refreshToken: string | null;
  pendingState: string | null;
  scopes: string[];
}

const DEFAULT_CURATOR_URL = "https://playlist-curator.vossmedien.de";

export class CuratorDeviceSessionStore {
  private readonly sessionPath: string;

  constructor(
    private readonly runtimeRoot: string,
    private readonly secureStorage: SecureStorageAdapter,
    private readonly configuredBaseUrl = process.env.PLAYLIST_CURATOR_URL,
  ) {
    this.sessionPath = path.join(
      path.resolve(runtimeRoot),
      "curator-device.json",
    );
  }

  identity(): DeviceIdentity {
    const stored = this.readStored();
    return {
      baseUrl: normalizeCuratorBaseUrl(
        this.configuredBaseUrl || stored?.baseUrl || DEFAULT_CURATOR_URL,
      ),
      deviceId: stored?.deviceId || `vj-${crypto.randomUUID()}`,
      deviceName: stored?.deviceName || `${os.hostname()} VJ Engine`,
    };
  }

  restore(): RestoredDeviceSession {
    const identity = this.identity();
    const stored = this.readStored();
    return {
      ...identity,
      refreshToken: this.decryptOptional(stored?.encryptedRefreshToken),
      pendingState: this.decryptOptional(stored?.encryptedPendingState),
      scopes: stored?.scopes ?? [],
    };
  }

  beginConnection(): { identity: DeviceIdentity; state: string } {
    this.requireEncryption();
    const identity = this.identity();
    const state = crypto.randomBytes(32).toString("base64url");
    const current = this.readStored();
    this.writeStored({
      version: 1,
      ...identity,
      encryptedPendingState: this.encrypt(state),
      encryptedRefreshToken: current?.encryptedRefreshToken,
      scopes: current?.scopes ?? [],
      updatedAt: new Date().toISOString(),
    });
    return { identity, state };
  }

  saveTokens(tokens: DeviceTokenResponse): void {
    this.requireEncryption();
    const identity = this.identity();
    this.writeStored({
      version: 1,
      ...identity,
      encryptedRefreshToken: this.encrypt(tokens.refreshToken),
      scopes: tokens.scopes,
      updatedAt: new Date().toISOString(),
    });
  }

  clear(): void {
    try {
      fs.rmSync(this.sessionPath, { force: true });
    } catch {
      return;
    }
  }

  private encrypt(value: string): string {
    return this.secureStorage.encryptString(value).toString("base64");
  }

  private decryptOptional(value: string | undefined): string | null {
    if (!value || !this.secureStorage.isEncryptionAvailable()) return null;
    try {
      return this.secureStorage.decryptString(Buffer.from(value, "base64"));
    } catch {
      return null;
    }
  }

  private requireEncryption(): void {
    if (!this.secureStorage.isEncryptionAvailable()) {
      throw new Error("secure_device_storage_unavailable");
    }
  }

  private readStored(): StoredDeviceSession | null {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(this.sessionPath, "utf8"),
      ) as Partial<StoredDeviceSession>;
      if (
        parsed.version !== 1 ||
        typeof parsed.baseUrl !== "string" ||
        typeof parsed.deviceId !== "string" ||
        typeof parsed.deviceName !== "string" ||
        !Array.isArray(parsed.scopes)
      )
        return null;
      return parsed as StoredDeviceSession;
    } catch {
      return null;
    }
  }

  private writeStored(value: StoredDeviceSession): void {
    fs.mkdirSync(path.dirname(this.sessionPath), { recursive: true });
    const temporaryPath = `${this.sessionPath}.${process.pid}.tmp`;
    fs.writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, {
      mode: 0o600,
    });
    fs.renameSync(temporaryPath, this.sessionPath);
    fs.chmodSync(this.sessionPath, 0o600);
  }
}

export function normalizeCuratorBaseUrl(value: string): string {
  const url = new URL(value.trim());
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new Error("curator_url_must_use_https");
  }
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/u, "");
}
