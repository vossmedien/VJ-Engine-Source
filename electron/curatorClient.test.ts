import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CuratorClient } from "./curatorClient";
import {
  CuratorDeviceSessionStore,
  type SecureStorageAdapter,
} from "./curatorDeviceSession";
import type { DeviceTokenResponse } from "./eventSetContracts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true });
});

function secureStorage(): SecureStorageAdapter {
  return {
    decryptString: (value) => value.toString("utf8"),
    encryptString: (value) => Buffer.from(value),
    isEncryptionAvailable: () => true,
  };
}

function tokens(refreshToken = "r".repeat(40)): DeviceTokenResponse {
  return {
    accessToken: "a".repeat(40),
    accessTokenExpiresAt: "2030-01-01T00:00:00.000Z",
    refreshToken,
    tokenType: "Bearer",
    clientKind: "vj-engine",
    scopes: ["event-sets:read", "event-preparations:write"],
  };
}

function listPayload() {
  return {
    contractVersion: 1,
    eventSets: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        title: "Party",
        vjBrief: "Bright",
        status: "PUBLISHED",
        versionId: "22222222-2222-4222-8222-222222222222",
        versionNumber: 1,
        trackCount: 100,
        contentHash: "a".repeat(64),
        publishedAt: "2026-07-14T12:00:00.000Z",
        updatedAt: "2026-07-14T12:00:00.000Z",
      },
    ],
    nextCursor: null,
  };
}

describe("CuratorClient", () => {
  it("binds browser callback state and accesses event sets", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-curator-client-"));
    roots.push(root);
    const session = new CuratorDeviceSessionStore(
      root,
      secureStorage(),
      "https://curator.example.test",
    );
    const fetchImpl = vi.fn(
      async (request: URL | RequestInfo, init?: RequestInit) => {
        const url = new URL(request.toString());
        if (url.pathname.endsWith("/auth/exchange")) {
          return Response.json(tokens());
        }
        expect(new Headers(init?.headers).get("authorization")).toBe(
          `Bearer ${"a".repeat(40)}`,
        );
        return Response.json(listPayload());
      },
    ) as typeof fetch;
    const client = new CuratorClient(session, fetchImpl);
    const connectionUrl = new URL(client.connectionUrl("de"));
    expect(connectionUrl.pathname).toBe("/de/devices/connect");
    const state = connectionUrl.searchParams.get("state");
    expect(state).toHaveLength(43);
    await client.completeConnection(
      `vjengine://playlist-curator/auth?code=${"c".repeat(40)}&state=${state}`,
    );
    expect((await client.listEventSets()).eventSets).toHaveLength(1);
    expect(client.status()).toMatchObject({
      connected: true,
      spotifyLiveEnabled: false,
    });
  });

  it("rotates the refresh token before the first API request", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-curator-client-"));
    roots.push(root);
    const session = new CuratorDeviceSessionStore(
      root,
      secureStorage(),
      "https://curator.example.test",
    );
    session.beginConnection();
    session.saveTokens(tokens("old-refresh-token".repeat(3)));
    const requests: string[] = [];
    const fetchImpl = vi.fn(async (request: URL | RequestInfo) => {
      const url = new URL(request.toString());
      requests.push(url.pathname);
      return url.pathname.endsWith("/auth/refresh")
        ? Response.json(tokens("new-refresh-token".repeat(3)))
        : Response.json(listPayload());
    }) as typeof fetch;
    const client = new CuratorClient(session, fetchImpl);
    await client.listEventSets();
    expect(requests).toEqual([
      "/api/devices/v1/auth/refresh",
      "/api/vj/v1/event-sets",
    ]);
    expect(session.restore().refreshToken).toBe("new-refresh-token".repeat(3));
  });

  it("clears a transient refresh error after the next successful refresh", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-curator-client-"));
    roots.push(root);
    const session = new CuratorDeviceSessionStore(
      root,
      secureStorage(),
      "https://curator.example.test",
    );
    session.beginConnection();
    session.saveTokens(tokens());
    let refreshAttempts = 0;
    const fetchImpl = vi.fn(async (request: URL | RequestInfo) => {
      const url = new URL(request.toString());
      if (url.pathname.endsWith("/auth/refresh")) {
        refreshAttempts += 1;
        if (refreshAttempts === 1) throw new Error("fetch failed");
        return Response.json(tokens());
      }
      return Response.json(listPayload());
    }) as typeof fetch;
    const client = new CuratorClient(session, fetchImpl);

    await expect(client.listEventSets()).rejects.toThrow("fetch failed");
    expect(client.status().error).toBe("fetch failed");
    await expect(client.listEventSets()).resolves.toMatchObject({
      eventSets: expect.any(Array),
    });
    expect(client.status().error).toBeUndefined();
  });

  it("surfaces retry-after without exposing response bodies", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-curator-client-"));
    roots.push(root);
    const session = new CuratorDeviceSessionStore(
      root,
      secureStorage(),
      "https://curator.example.test",
    );
    session.beginConnection();
    session.saveTokens(tokens());
    const fetchImpl = vi.fn(async (request: URL | RequestInfo) => {
      const url = new URL(request.toString());
      return url.pathname.endsWith("/auth/refresh")
        ? Response.json(tokens())
        : Response.json(
            { error: "Slow down", code: "RATE_LIMITED", secret: "hidden" },
            { status: 429, headers: { "Retry-After": "7" } },
          );
    }) as typeof fetch;
    const client = new CuratorClient(session, fetchImpl);
    await expect(client.listEventSets()).rejects.toMatchObject({
      code: "RATE_LIMITED",
      retryAfterSeconds: 7,
    });
  });

  it("rejects unsupported contract versions before importing a set", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-curator-client-"));
    roots.push(root);
    const session = new CuratorDeviceSessionStore(
      root,
      secureStorage(),
      "https://curator.example.test",
    );
    session.beginConnection();
    session.saveTokens(tokens());
    const fetchImpl = vi.fn(async (request: URL | RequestInfo) => {
      const url = new URL(request.toString());
      return url.pathname.endsWith("/auth/refresh")
        ? Response.json(tokens())
        : Response.json({ ...listPayload(), contractVersion: 2 });
    }) as typeof fetch;

    await expect(
      new CuratorClient(session, fetchImpl).listEventSets(),
    ).rejects.toMatchObject({
      code: "CURATOR_CONTRACT_VERSION_UNSUPPORTED",
      status: 502,
    });
  });
});
