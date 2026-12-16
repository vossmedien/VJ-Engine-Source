import fs from "node:fs";
import http from "node:http";
import { Duplex } from "node:stream";
import { WebSocket as WsClient, WebSocketServer, type RawData } from "ws";
import { applyRemoteCommand } from "./remoteCommandHandler";
import {
  parseRemoteCommandIdempotencyKey,
  remoteCommandFingerprint,
  RemoteCommandIdempotencyCache,
} from "./remoteCommandIdempotency";
import {
  buildRemoteUrl,
  firstLanAddress,
  resolveRemoteClientBuildId,
} from "./remoteClientBuild";
import { handleLocalCorsRequest } from "./remoteCors";
import { handleRemoteEventSetApi } from "./remoteEventSetApi";
import { handleRemoteLibraryTrackApi } from "./remoteLibraryTrackApi";
import {
  parseRequestUrl,
  parseSocketPayload,
  readJsonBody,
  writeJson,
} from "./remoteHttpUtils";
import { handleRemoteOpsApi } from "./remoteOpsApi";
import { handleRuntimeApiRequest } from "./remoteRuntimeApi";
import { serveStaticFile, streamFile } from "./remoteStaticFiles";
import { handleTrackProviderApiRequest } from "./remoteTrackProviderApi";
import { handleTrackPregenerationApiRequest } from "./remoteTrackPregenerationApi";
import { hasRemoteToken } from "./remoteTokenAuth";
import type { PlayerState } from "./playerState";
import {
  createPlayerStateFastPatch,
  playerStateTransportProtocolVersion,
} from "./playerStateTransport";
import type {
  RemoteServerOptions,
  RemoteServerStatus,
} from "./remoteServerTypes";

export type {
  RemoteAction,
  RemoteServerOptions,
  RemoteServerStatus,
} from "./remoteServerTypes";

export class RemoteServer {
  private readonly options: RemoteServerOptions;
  private readonly clientBuildId: string;
  private readonly server: http.Server;
  private readonly websocketServer = new WebSocketServer({ noServer: true });
  private readonly clients = new Set<WsClient>();
  private readonly clientsNeedingResync = new Set<WsClient>();
  private readonly clientStateRevisions = new Map<WsClient, number>();
  private readonly stateBroadcastCoalesceMs: number;
  private readonly websocketHighWaterMarkBytes: number;
  private readonly commandIdempotency = new RemoteCommandIdempotencyCache<
    ReturnType<typeof applyRemoteCommand>
  >();
  private readonly transportCounters = {
    backpressureSkips: 0,
    beatMessagesSent: 0,
    bytesSent: 0,
    coalescedBroadcasts: 0,
    controlMessagesSent: 0,
    deltaMessagesSent: 0,
    fullSnapshotsSent: 0,
    maxBufferedAmountBytes: 0,
    messagesSent: 0,
    resyncSnapshotsSent: 0,
  };
  private beatBroadcastTimer: NodeJS.Timeout | null = null;
  private stateBroadcastTimer: NodeJS.Timeout | null = null;
  private pendingStateBroadcast: "fast" | "full" | null = null;
  private lastBroadcastPlayerState: PlayerState | null = null;
  private lastBroadcastRevision = 0;
  private stateRevision = 0;
  private port = 0;
  private host = "127.0.0.1";

  constructor(options: RemoteServerOptions) {
    this.options = options;
    this.stateBroadcastCoalesceMs = Math.max(
      0,
      options.stateBroadcastCoalesceMs ?? 16,
    );
    this.websocketHighWaterMarkBytes = Math.max(
      16_384,
      options.websocketHighWaterMarkBytes ?? 262_144,
    );
    this.clientBuildId = resolveRemoteClientBuildId(options.staticRoot);
    this.server = http.createServer((request, response) => {
      void this.handleHttpRequest(request, response);
    });
    this.server.on("upgrade", (request, socket, head) => {
      this.handleUpgrade(request, socket, head);
    });
    this.websocketServer.on("connection", (socket) => {
      const initializeBroadcastBase = this.clients.size === 0;
      this.clients.add(socket);
      this.sendFullSnapshot(socket, false, initializeBroadcastBase);
      socket.on("message", (message) => {
        this.handleSocketMessage(socket, message);
      });
      socket.on("close", () => {
        this.clients.delete(socket);
        this.clientsNeedingResync.delete(socket);
        this.clientStateRevisions.delete(socket);
      });
    });
  }

  async start(): Promise<RemoteServerStatus> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(
        this.options.port,
        this.options.bindHost ?? "0.0.0.0",
        () => {
          this.server.off("error", reject);
          resolve();
        },
      );
    });
    const address = this.server.address();
    this.port = typeof address === "object" && address ? address.port : 0;
    this.host = firstLanAddress() ?? "127.0.0.1";
    return this.status(true);
  }

  async stop(): Promise<void> {
    this.commandIdempotency.clear();
    if (this.beatBroadcastTimer) {
      clearTimeout(this.beatBroadcastTimer);
      this.beatBroadcastTimer = null;
    }
    if (this.stateBroadcastTimer) {
      clearTimeout(this.stateBroadcastTimer);
      this.stateBroadcastTimer = null;
      this.pendingStateBroadcast = null;
    }

    for (const client of this.clients) {
      client.close();
    }
    this.clients.clear();

    if (!this.server.listening) {
      return;
    }

    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });
  }

  status(includeToken = false): RemoteServerStatus {
    const localUrl = buildRemoteUrl(
      "127.0.0.1",
      this.port,
      this.options.token,
      this.clientBuildId,
    );
    const lanUrl = buildRemoteUrl(
      this.host,
      this.port,
      this.options.token,
      this.clientBuildId,
    );
    return {
      clientBuildId: this.clientBuildId,
      enabled: this.port > 0,
      host: this.host,
      port: this.port,
      localUrl,
      lanUrl,
      token: includeToken ? this.options.token : undefined,
      tokenRequired: true,
      transport: this.transportMetrics(),
      websocketClients: this.clients.size,
    };
  }

  broadcast(mode: "fast" | "full" = "full"): void {
    this.stateRevision += 1;

    if (this.clients.size === 0) {
      return;
    }

    if (this.stateBroadcastTimer) {
      if (mode === "full") this.pendingStateBroadcast = "full";
      this.transportCounters.coalescedBroadcasts += 1;
      return;
    }

    this.pendingStateBroadcast = mode;
    this.stateBroadcastTimer = setTimeout(() => {
      this.stateBroadcastTimer = null;
      const pending = this.pendingStateBroadcast ?? "full";
      this.pendingStateBroadcast = null;
      this.flushStateBroadcast(pending);
    }, this.stateBroadcastCoalesceMs);
  }

  broadcastBeatClock(): void {
    if (this.clients.size === 0 || this.beatBroadcastTimer) {
      return;
    }

    this.beatBroadcastTimer = setTimeout(() => {
      this.beatBroadcastTimer = null;

      if (this.clients.size === 0) {
        return;
      }

      const message = JSON.stringify({
        type: "beat-clock",
        payload: this.options.getBeatClockState(),
      });

      for (const client of this.clients) {
        this.sendSerialized(client, message, "beat");
      }
    }, 50);
  }

  private async handleHttpRequest(
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<void> {
    const requestUrl = parseRequestUrl(request);

    if (handleLocalCorsRequest(request, response)) {
      return;
    }

    if (requestUrl.pathname.startsWith("/api/remote/")) {
      await this.handleApiRequest(request, response, requestUrl);
      return;
    }

    if (requestUrl.pathname.startsWith("/api/uploads/")) {
      await this.handleUploadApiRequest(request, response, requestUrl);
      return;
    }

    if (requestUrl.pathname.startsWith("/api/runtime/")) {
      await handleRuntimeApiRequest({
        request,
        response,
        requestUrl,
        hasValidToken: () =>
          hasRemoteToken(request, requestUrl, this.options.token),
        listWorkerJobFailures: this.options.listWorkerJobFailures,
        acknowledgeWorkerJobFailures: this.options.acknowledgeWorkerJobFailures,
        broadcast: () => this.broadcast(),
      });
      return;
    }

    if (requestUrl.pathname.startsWith("/api/library/")) {
      await handleRemoteLibraryTrackApi({
        request,
        response,
        requestUrl,
        options: this.options,
        broadcast: () => this.broadcast(),
      });
      return;
    }

    if (requestUrl.pathname.startsWith("/api/event-sets/")) {
      await handleRemoteEventSetApi({
        request,
        response,
        requestUrl,
        options: this.options,
        broadcast: () => this.broadcast(),
      });
      return;
    }

    if (
      requestUrl.pathname.startsWith("/api/curator/") ||
      requestUrl.pathname.startsWith("/api/providers/") ||
      requestUrl.pathname.startsWith("/api/event-mode/") ||
      requestUrl.pathname.startsWith("/api/ai-video/")
    ) {
      await handleRemoteOpsApi({
        request,
        response,
        requestUrl,
        options: this.options,
        broadcast: () => this.broadcast(),
      });
      return;
    }

    if (requestUrl.pathname.startsWith("/api/track-sources/")) {
      await handleTrackProviderApiRequest({
        request,
        response,
        requestUrl,
        hasValidToken: () =>
          hasRemoteToken(request, requestUrl, this.options.token),
        getTrackProviderStatus: this.options.getTrackProviderStatus,
        importTrackSetlist: this.options.importTrackSetlist,
        clearTrackSetlist: this.options.clearTrackSetlist,
        setActiveTrackSetlist: this.options.setActiveTrackSetlist,
        selectTrackSource: this.options.selectTrackSource,
        recognizeWithShazamKit: this.options.recognizeWithShazamKit,
        broadcast: () => this.broadcast(),
      });
      return;
    }

    if (requestUrl.pathname.startsWith("/api/track-pregeneration/")) {
      await handleTrackPregenerationApiRequest({
        request,
        response,
        requestUrl,
        hasValidToken: () =>
          hasRemoteToken(request, requestUrl, this.options.token),
        startTrackPregenerationRun: this.options.startTrackPregenerationRun,
        listTrackPregenerationRuns: this.options.listTrackPregenerationRuns,
        getTrackPregenerationRun: this.options.getTrackPregenerationRun,
        cancelTrackPregenerationRun: this.options.cancelTrackPregenerationRun,
        broadcast: () => this.broadcast(),
      });
      return;
    }

    if (requestUrl.pathname.startsWith("/api/media/")) {
      this.handleMediaRequest(request, response, requestUrl);
      return;
    }

    this.serveStatic(requestUrl, response);
  }

  private async handleApiRequest(
    request: http.IncomingMessage,
    response: http.ServerResponse,
    requestUrl: URL,
  ): Promise<void> {
    if (!hasRemoteToken(request, requestUrl, this.options.token)) {
      writeJson(response, 401, { ok: false, error: "unauthorized" });
      return;
    }

    if (
      request.method === "GET" &&
      requestUrl.pathname === "/api/remote/status"
    ) {
      writeJson(response, 200, { ok: true, ...this.buildPayload() });
      return;
    }

    if (
      request.method === "POST" &&
      requestUrl.pathname === "/api/remote/command"
    ) {
      let payload: unknown;

      try {
        payload = await readJsonBody(request);
      } catch {
        writeJson(response, 400, { ok: false, error: "invalid_payload" });
        return;
      }

      const idempotency = parseRemoteCommandIdempotencyKey(
        request.headers["idempotency-key"],
      );
      if (idempotency.error) {
        writeJson(response, 400, { ok: false, error: idempotency.error });
        return;
      }

      const revisionBeforeCommand = this.stateRevision;
      const execution = this.commandIdempotency.execute(
        idempotency.key,
        remoteCommandFingerprint(payload),
        () => applyRemoteCommand(this.options, payload),
      );
      if (execution.kind === "conflict") {
        writeJson(response, 409, {
          ok: false,
          error: "idempotency_key_conflict",
        });
        return;
      }
      const result = execution.result;
      if (result.ok && !execution.deduplicated) {
        this.ensureCommandRevision(revisionBeforeCommand);
      }
      writeJson(response, result.ok ? 200 : 400, {
        ...result,
        deduplicated: execution.deduplicated,
        state: this.buildPayload(),
      });
      return;
    }

    writeJson(response, 404, { ok: false, error: "not_found" });
  }

  private async handleUploadApiRequest(
    request: http.IncomingMessage,
    response: http.ServerResponse,
    requestUrl: URL,
  ): Promise<void> {
    if (
      request.method === "POST" &&
      requestUrl.pathname === "/api/uploads/sessions"
    ) {
      if (!hasRemoteToken(request, requestUrl, this.options.token)) {
        writeJson(response, 401, { ok: false, error: "unauthorized" });
        return;
      }

      writeJson(response, 201, {
        ok: true,
        session: this.options.createUploadSession
          ? await this.options.createUploadSession(this.publicBaseUrl())
          : null,
      });
      return;
    }
    if (
      request.method === "GET" &&
      requestUrl.pathname === "/api/uploads/sessions"
    ) {
      if (!hasRemoteToken(request, requestUrl, this.options.token)) {
        writeJson(response, 401, { ok: false, error: "unauthorized" });
        return;
      }

      writeJson(response, 200, {
        ok: true,
        sessions: this.options.listUploadSessions?.() ?? [],
      });
      return;
    }
    const cancelMatch = requestUrl.pathname.match(
      /^\/api\/uploads\/([a-zA-Z0-9_-]{3,96})\/files\/([a-zA-Z0-9_-]{3,96})\/cancel$/,
    );
    if (request.method === "POST" && cancelMatch) {
      const uploadToken =
        requestUrl.searchParams.get("uploadToken") ?? undefined;
      const remoteAllowed = hasRemoteToken(
        request,
        requestUrl,
        this.options.token,
      );
      const result = uploadToken
        ? this.options.cancelUploadFile?.(
            cancelMatch[1],
            uploadToken,
            cancelMatch[2],
          )
        : remoteAllowed
          ? this.options.cancelUploadFileByRemote?.(
              cancelMatch[1],
              cancelMatch[2],
            )
          : null;

      if (!uploadToken && !remoteAllowed) {
        writeJson(response, 401, { ok: false, error: "unauthorized" });
        return;
      }

      if (!result) {
        writeJson(response, 503, { ok: false, error: "uploads_unavailable" });
        return;
      }

      writeJson(response, result.status, result.payload);
      this.broadcast();
      return;
    }
    const match = requestUrl.pathname.match(
      /^\/api\/uploads\/([a-zA-Z0-9_-]{3,96})(\/files)?$/,
    );
    if (!match) {
      writeJson(response, 404, { ok: false, error: "not_found" });
      return;
    }

    const sessionId = match[1];
    const uploadToken = requestUrl.searchParams.get("uploadToken") ?? undefined;

    if (request.method === "GET" && !match[2]) {
      const session = this.options.getUploadSession?.(sessionId, uploadToken);
      writeJson(response, session ? 200 : 401, {
        ok: Boolean(session),
        session,
        error: session ? undefined : "unauthorized",
      });
      return;
    }

    if (request.method === "POST" && match[2]) {
      const result = await this.options.receiveUploadFile?.(
        sessionId,
        uploadToken,
        requestUrl,
        request,
      );

      if (!result) {
        writeJson(response, 503, { ok: false, error: "uploads_unavailable" });
        return;
      }

      writeJson(response, result.status, result.payload);
      this.broadcast();
      return;
    }

    writeJson(response, 404, { ok: false, error: "not_found" });
  }

  private handleMediaRequest(
    request: http.IncomingMessage,
    response: http.ServerResponse,
    requestUrl: URL,
  ): void {
    if (!hasRemoteToken(request, requestUrl, this.options.token)) {
      writeJson(response, 401, { ok: false, error: "unauthorized" });
      return;
    }

    const match = requestUrl.pathname.match(
      /^\/api\/media\/assets\/([a-zA-Z0-9_-]{3,96})\/(proxy|poster|thumbnail)$/,
    );

    if (!match) {
      writeJson(response, 404, { ok: false, error: "not_found" });
      return;
    }

    const [, assetId, kind] = match;
    const mediaPath = this.options.resolveMediaPath(
      assetId,
      kind as "proxy" | "poster" | "thumbnail",
    );

    if (!mediaPath || !fs.existsSync(mediaPath)) {
      writeJson(response, 404, { ok: false, error: "not_found" });
      return;
    }

    streamFile(request, response, mediaPath);
  }

  private handleUpgrade(
    request: http.IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): void {
    const requestUrl = parseRequestUrl(request);

    if (
      requestUrl.pathname !== "/api/remote/socket" ||
      !hasRemoteToken(request, requestUrl, this.options.token)
    ) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    this.websocketServer.handleUpgrade(request, socket, head, (websocket) => {
      this.websocketServer.emit("connection", websocket, request);
    });
  }

  private handleSocketMessage(socket: WsClient, message: RawData): void {
    const payload = parseSocketPayload(message);
    const revisionBeforeCommand = this.stateRevision;
    const result = applyRemoteCommand(this.options, payload);
    this.sendSocket(socket, { type: "ack", ...result });
    if (result.ok) this.ensureCommandRevision(revisionBeforeCommand);
  }

  private serveStatic(requestUrl: URL, response: http.ServerResponse): void {
    serveStaticFile(this.options.staticRoot, requestUrl, response);
  }

  private buildPayload(
    playerState = this.options.getPlayerState(),
  ): Record<string, unknown> {
    return {
      remote: this.status(false),
      playerState,
      libraryClips: this.options.getLibraryClips(),
      beatClockState: this.options.getBeatClockState(),
      buildProvenance: this.options.getBuildProvenance?.() ?? null,
      displays: this.options.getDisplays(),
      runtimePaths: this.options.getRuntimePaths(),
      eventSets: this.options.getEventSetStatus?.() ?? null,
    };
  }

  private sendSocket(socket: WsClient, payload: unknown): void {
    this.sendSerialized(socket, JSON.stringify(payload), "control");
  }

  private ensureCommandRevision(revisionBeforeCommand: number): void {
    if (this.stateRevision === revisionBeforeCommand) {
      this.broadcast();
      return;
    }

    if (this.stateBroadcastTimer) this.pendingStateBroadcast = "full";
  }

  private flushStateBroadcast(mode: "fast" | "full"): void {
    const playerStatePayload = this.options.getPlayerState();
    const currentPlayerState = asPlayerState(playerStatePayload);
    const baseRevision = this.lastBroadcastRevision;
    const revision = this.stateRevision;
    const patch =
      mode === "fast" && currentPlayerState
        ? createPlayerStateFastPatch(
            this.lastBroadcastPlayerState,
            currentPlayerState,
          )
        : null;

    if (!patch || !currentPlayerState) {
      const serialized = this.serializedFullSnapshot(playerStatePayload);
      for (const client of this.clients) {
        if (
          !this.clientsNeedingResync.has(client) &&
          this.clientStateRevisions.get(client) === revision
        ) {
          continue;
        }
        const resync = this.clientsNeedingResync.has(client);
        if (this.sendSerialized(client, serialized, "full")) {
          this.clientStateRevisions.set(client, revision);
          this.clientsNeedingResync.delete(client);
          if (resync) this.transportCounters.resyncSnapshotsSent += 1;
        }
      }
      this.lastBroadcastPlayerState = currentPlayerState;
      this.lastBroadcastRevision = revision;
      return;
    }

    const serializedDelta = JSON.stringify({
      type: "state-delta",
      baseRevision,
      payload: { playerState: patch },
      protocolVersion: playerStateTransportProtocolVersion,
      revision,
    });
    let serializedResync: string | null = null;

    for (const client of this.clients) {
      const clientRevision = this.clientStateRevisions.get(client);
      if (
        !this.clientsNeedingResync.has(client) &&
        clientRevision === revision
      ) {
        continue;
      }
      if (
        this.clientsNeedingResync.has(client) ||
        clientRevision !== baseRevision
      ) {
        serializedResync ??= this.serializedFullSnapshot(playerStatePayload);
        if (this.sendSerialized(client, serializedResync, "full")) {
          this.clientStateRevisions.set(client, revision);
          this.clientsNeedingResync.delete(client);
          this.transportCounters.resyncSnapshotsSent += 1;
        }
        continue;
      }
      if (this.sendSerialized(client, serializedDelta, "delta")) {
        this.clientStateRevisions.set(client, revision);
      }
    }
    this.lastBroadcastPlayerState = currentPlayerState;
    this.lastBroadcastRevision = revision;
  }

  private sendFullSnapshot(
    socket: WsClient,
    resync: boolean,
    initializeBroadcastBase: boolean,
  ): void {
    const playerStatePayload = this.options.getPlayerState();
    if (
      this.sendSerialized(
        socket,
        this.serializedFullSnapshot(playerStatePayload),
        "full",
      )
    ) {
      this.clientStateRevisions.set(socket, this.stateRevision);
      this.clientsNeedingResync.delete(socket);
      if (initializeBroadcastBase) {
        this.lastBroadcastPlayerState = asPlayerState(playerStatePayload);
        this.lastBroadcastRevision = this.stateRevision;
      }
      if (resync) this.transportCounters.resyncSnapshotsSent += 1;
    }
  }

  private serializedFullSnapshot(
    playerState = this.options.getPlayerState(),
  ): string {
    return JSON.stringify({
      type: "state",
      payload: this.buildPayload(playerState),
      protocolVersion: playerStateTransportProtocolVersion,
      revision: this.stateRevision,
    });
  }

  private sendSerialized(
    socket: WsClient,
    message: string,
    kind: "beat" | "control" | "delta" | "full",
  ): boolean {
    if (socket.readyState !== WsClient.OPEN) return false;
    const bufferedAmount = Number(socket.bufferedAmount) || 0;
    this.transportCounters.maxBufferedAmountBytes = Math.max(
      this.transportCounters.maxBufferedAmountBytes,
      bufferedAmount,
    );
    if (bufferedAmount > this.websocketHighWaterMarkBytes) {
      this.transportCounters.backpressureSkips += 1;
      if (kind === "delta" || kind === "full") {
        this.clientsNeedingResync.add(socket);
      }
      return false;
    }

    socket.send(message);
    this.transportCounters.messagesSent += 1;
    this.transportCounters.bytesSent += Buffer.byteLength(message);
    if (kind === "beat") this.transportCounters.beatMessagesSent += 1;
    if (kind === "control") this.transportCounters.controlMessagesSent += 1;
    if (kind === "delta") this.transportCounters.deltaMessagesSent += 1;
    if (kind === "full") this.transportCounters.fullSnapshotsSent += 1;
    return true;
  }

  private transportMetrics() {
    const bufferedAmountBytes = [...this.clients].reduce(
      (total, client) => total + (Number(client.bufferedAmount) || 0),
      0,
    );
    this.transportCounters.maxBufferedAmountBytes = Math.max(
      this.transportCounters.maxBufferedAmountBytes,
      bufferedAmountBytes,
    );
    return {
      ...this.transportCounters,
      bufferedAmountBytes,
      highWaterMarkBytes: this.websocketHighWaterMarkBytes,
      protocolVersion: playerStateTransportProtocolVersion,
      revision: this.stateRevision,
    };
  }

  private publicBaseUrl(): string {
    return `http://${this.host}:${this.port}/`;
  }
}

function asPlayerState(value: unknown): PlayerState | null {
  if (!value || typeof value !== "object") return null;
  const state = value as Partial<PlayerState>;
  return state.visual && state.layers && Array.isArray(state.playlist)
    ? (state as PlayerState)
    : null;
}
