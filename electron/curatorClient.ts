import { createHash } from "node:crypto";
import { ZodError, type z } from "zod";
import { CuratorDeviceSessionStore } from "./curatorDeviceSession";
import type { CuratorConnectionStatus } from "./eventSetApplicationContracts";
import {
  deviceTokenResponseSchema,
  eventSetListSchema,
  eventSetVersionSchema,
  spotifyLiveStatusSchema,
  type DeviceTokenResponse,
  type EventSetList,
  type EventSetPreparationUpdate,
  type EventSetTrackPreparationUpdate,
  type EventSetVersion,
  type SpotifyLiveStatus,
} from "./eventSetContracts";

const ACCESS_TOKEN_MARGIN_MS = 60_000;
const REQUEST_TIMEOUT_MS = 8_000;

type FetchLike = typeof fetch;

export class CuratorApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "CuratorApiError";
  }
}

interface AccessSession {
  token: string;
  expiresAtMs: number;
  scopes: string[];
}

export class CuratorClient {
  private access: AccessSession | null = null;
  private refreshPromise: Promise<AccessSession> | null = null;
  private lastError = "";

  constructor(
    private readonly sessions: CuratorDeviceSessionStore,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  connectionUrl(locale: "de" | "en" = "de"): string {
    const { identity, state } = this.sessions.beginConnection();
    const url = new URL(`/${locale}/devices/connect`, identity.baseUrl);
    url.searchParams.set("deviceId", identity.deviceId);
    url.searchParams.set("deviceName", identity.deviceName);
    url.searchParams.set("platform", "macos");
    url.searchParams.set("clientKind", "vj-engine");
    url.searchParams.set("state", state);
    return url.toString();
  }

  async completeConnection(
    callbackUrl: string,
  ): Promise<CuratorConnectionStatus> {
    const callback = new URL(callbackUrl);
    if (
      callback.protocol !== "vjengine:" ||
      callback.hostname !== "playlist-curator"
    ) {
      throw new CuratorApiError(
        "Invalid Playlist Curator callback",
        400,
        "CURATOR_CALLBACK_INVALID",
      );
    }
    const code = callback.searchParams.get("code") ?? "";
    const state = callback.searchParams.get("state") ?? "";
    const restored = this.sessions.restore();
    if (!code || !state || state !== restored.pendingState) {
      throw new CuratorApiError(
        "Playlist Curator connection state does not match",
        401,
        "CURATOR_CALLBACK_STATE_MISMATCH",
      );
    }
    const tokens = await this.requestToken("/api/devices/v1/auth/exchange", {
      code,
      deviceId: restored.deviceId,
      state,
    });
    this.acceptTokens(tokens);
    this.lastError = "";
    return this.status();
  }

  status(): CuratorConnectionStatus {
    const restored = this.sessions.restore();
    const scopes = this.access?.scopes ?? restored.scopes;
    return {
      connected: Boolean(this.access || restored.refreshToken),
      baseUrl: restored.baseUrl,
      deviceId: restored.deviceId,
      deviceName: restored.deviceName,
      scopes,
      spotifyLiveEnabled:
        scopes.includes("spotify-live:read") &&
        scopes.includes("spotify-playback:control"),
      ...(this.lastError ? { error: this.lastError } : {}),
    };
  }

  async listEventSets(): Promise<EventSetList> {
    const eventSets: EventSetList["eventSets"] = [];
    let cursor: string | null = null;
    for (let pageIndex = 0; pageIndex < 10; pageIndex += 1) {
      const endpoint: string = cursor
        ? `/api/vj/v1/event-sets?limit=100&cursor=${encodeURIComponent(cursor)}`
        : "/api/vj/v1/event-sets?limit=100";
      const page: EventSetList = await this.getJson(
        endpoint,
        eventSetListSchema,
      );
      eventSets.push(...page.eventSets);
      cursor = page.nextCursor;
      if (!cursor) return { contractVersion: 1, eventSets, nextCursor: null };
    }
    return { contractVersion: 1, eventSets, nextCursor: cursor };
  }

  async getEventSet(input: {
    eventSetId: string;
    versionId: string;
    etag?: string;
  }): Promise<{
    version: EventSetVersion | null;
    etag: string | null;
    notModified: boolean;
  }> {
    const endpoint =
      `/api/vj/v1/event-sets/${encodeURIComponent(input.eventSetId)}` +
      `?version=${encodeURIComponent(input.versionId)}`;
    const response = await this.authorizedFetch(endpoint, {
      headers: input.etag ? { "If-None-Match": input.etag } : undefined,
    });
    if (response.status === 304) {
      return { version: null, etag: input.etag ?? null, notModified: true };
    }
    await throwForResponse(response);
    return {
      version: parseContractResponse(
        eventSetVersionSchema,
        await response.json(),
      ),
      etag: response.headers.get("etag"),
      notModified: false,
    };
  }

  async spotifyLive(): Promise<SpotifyLiveStatus> {
    return this.getJson("/api/vj/v1/spotify/live", spotifyLiveStatusSchema);
  }

  async spotifyCommand(
    command:
      | {
          action: "start-set";
          eventSetId: string;
          versionId: string;
          deviceId?: string;
        }
      | { action: "pause" | "resume" | "next" | "previous"; deviceId?: string },
  ): Promise<void> {
    await this.sendJson("/api/vj/v1/spotify/playback", "POST", command);
  }

  async updatePreparation(
    eventSetId: string,
    update: EventSetPreparationUpdate,
  ): Promise<void> {
    await this.sendJson(
      `/api/vj/v1/event-sets/${encodeURIComponent(eventSetId)}/preparation`,
      "PUT",
      update,
    );
  }

  async updateTrackPreparations(input: {
    eventSetId: string;
    versionId: string;
    deviceId: string;
    revision: number;
    tracks: EventSetTrackPreparationUpdate[];
  }): Promise<void> {
    const payload = {
      versionId: input.versionId,
      deviceId: input.deviceId,
      revision: input.revision,
      tracks: input.tracks,
    };
    const idempotencyKey = `vjprep_${createHash("sha256")
      .update(JSON.stringify(payload))
      .digest("hex")}`;
    await this.sendJson(
      `/api/vj/v1/event-sets/${encodeURIComponent(input.eventSetId)}` +
        "/preparation/tracks",
      "PATCH",
      payload,
      { "Idempotency-Key": idempotencyKey },
    );
  }

  async disconnect(): Promise<void> {
    try {
      if (this.status().connected) {
        await this.authorizedFetch("/api/devices/v1/auth/logout", {
          method: "POST",
        });
      }
    } finally {
      this.access = null;
      this.sessions.clear();
      this.lastError = "";
    }
  }

  private async getJson<T>(endpoint: string, schema: z.ZodType<T>): Promise<T> {
    const response = await this.authorizedFetch(endpoint);
    await throwForResponse(response);
    return parseContractResponse(schema, await response.json());
  }

  private async sendJson(
    endpoint: string,
    method: "POST" | "PUT" | "PATCH",
    body: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<void> {
    const response = await this.authorizedFetch(endpoint, {
      method,
      headers: { "Content-Type": "application/json", ...extraHeaders },
      body: JSON.stringify(body),
    });
    await throwForResponse(response);
  }

  private async authorizedFetch(
    endpoint: string,
    init: RequestInit = {},
    retry = true,
  ): Promise<Response> {
    const access = await this.validAccess();
    const identity = this.sessions.identity();
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${access.token}`);
    const response = await this.fetchImpl(new URL(endpoint, identity.baseUrl), {
      ...init,
      headers,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 401 && retry) {
      this.access = null;
      await this.refreshAccess();
      return this.authorizedFetch(endpoint, init, false);
    }
    return response;
  }

  private async validAccess(): Promise<AccessSession> {
    if (
      this.access &&
      this.access.expiresAtMs > Date.now() + ACCESS_TOKEN_MARGIN_MS
    ) {
      return this.access;
    }
    return this.refreshAccess();
  }

  private async refreshAccess(): Promise<AccessSession> {
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = this.refreshAccessOnce().finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  private async refreshAccessOnce(): Promise<AccessSession> {
    const restored = this.sessions.restore();
    if (!restored.refreshToken) {
      throw new CuratorApiError(
        "Playlist Curator is not connected",
        401,
        "CURATOR_NOT_CONNECTED",
      );
    }
    try {
      const tokens = await this.requestToken("/api/devices/v1/auth/refresh", {
        refreshToken: restored.refreshToken,
      });
      return this.acceptTokens(tokens);
    } catch (error) {
      if (error instanceof CuratorApiError && error.status === 401) {
        this.sessions.clear();
      }
      this.lastError = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  private acceptTokens(tokens: DeviceTokenResponse): AccessSession {
    this.sessions.saveTokens(tokens);
    this.lastError = "";
    this.access = {
      token: tokens.accessToken,
      expiresAtMs: new Date(tokens.accessTokenExpiresAt).getTime(),
      scopes: tokens.scopes,
    };
    return this.access;
  }

  private async requestToken(
    endpoint: string,
    body: unknown,
  ): Promise<DeviceTokenResponse> {
    const identity = this.sessions.identity();
    const response = await this.fetchImpl(new URL(endpoint, identity.baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    await throwForResponse(response);
    return parseContractResponse(
      deviceTokenResponseSchema,
      await response.json(),
    );
  }
}

function parseContractResponse<T>(schema: z.ZodType<T>, payload: unknown): T {
  try {
    return schema.parse(payload);
  } catch (error) {
    if (!(error instanceof ZodError)) throw error;
    const contractVersion =
      payload && typeof payload === "object"
        ? Reflect.get(payload, "contractVersion")
        : undefined;
    if (contractVersion !== undefined && contractVersion !== 1) {
      throw new CuratorApiError(
        "Playlist Curator contract version is not supported",
        502,
        "CURATOR_CONTRACT_VERSION_UNSUPPORTED",
      );
    }
    throw new CuratorApiError(
      "Playlist Curator returned an invalid contract payload",
      502,
      "CURATOR_CONTRACT_INVALID",
    );
  }
}

async function throwForResponse(response: Response): Promise<void> {
  if (response.ok) return;
  let payload: { error?: string; code?: string } = {};
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    payload = {};
  }
  const retryAfter = Number(response.headers.get("retry-after"));
  throw new CuratorApiError(
    payload.error || `Playlist Curator request failed (${response.status})`,
    response.status,
    payload.code || "CURATOR_REQUEST_FAILED",
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
  );
}
