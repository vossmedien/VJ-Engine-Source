import { afterEach, describe, expect, it } from "vitest";
import { RemoteServer } from "./remoteServer";
import type { RemoteServerOptions } from "./remoteServerTypes";
import {
  registerInProcessRemote,
  requestJson,
  unregisterInProcessRemote,
} from "./remoteServerInProcessHarness.testUtils";

describe("remote Event Set API", () => {
  let remote: RemoteServer | null = null;

  afterEach(() => {
    unregisterInProcessRemote(remote);
    remote = null;
  });

  it("requires the remote token", async () => {
    remote = createRemote();
    const baseUrl = registerInProcessRemote(remote);
    const response = await requestJson(
      `${baseUrl}/api/event-sets/status`,
      "GET",
    );
    expect(response.status).toBe(401);
    expect(response.json.error).toBe("unauthorized");
  });

  it("returns status and validates activation payloads", async () => {
    const activations: unknown[] = [];
    remote = createRemote({
      getEventSetStatus: () => ({ state: { mode: "manual" }, sets: [] }),
      activateEventSet: (payload) => {
        activations.push(payload);
        return { state: { activeVersionId: payload.versionId } };
      },
    });
    const baseUrl = registerInProcessRemote(remote);
    const token = "?token=test-token";

    const status = await requestJson(
      `${baseUrl}/api/event-sets/status${token}`,
      "GET",
    );
    const invalid = await requestJson(
      `${baseUrl}/api/event-sets/activate${token}`,
      "POST",
      { eventSetId: "set_one", mode: "manual" },
    );
    const activated = await requestJson(
      `${baseUrl}/api/event-sets/activate${token}`,
      "POST",
      { eventSetId: "set_one", versionId: "version_one", mode: "manual" },
    );

    expect(status.json.result).toEqual({ state: { mode: "manual" }, sets: [] });
    expect(invalid.status).toBe(400);
    expect(activated.status).toBe(200);
    expect(activations).toEqual([
      { eventSetId: "set_one", versionId: "version_one", mode: "manual" },
    ]);
  });

  it("requires explicit nonzero AI budget confirmation", async () => {
    const preparations: unknown[] = [];
    remote = createRemote({
      prepareEventSet: (config) => {
        preparations.push(config);
        return { id: "prep_one", status: "running" };
      },
    });
    const baseUrl = registerInProcessRemote(remote);
    const url = `${baseUrl}/api/event-sets/prepare?token=test-token`;

    const rejected = await requestJson(url, "POST", {
      targetPerTrack: 2,
      poolTarget: 24,
      includeAi: true,
      aiBudgetUsd: 5,
      aiCostConfirmed: false,
    });
    const accepted = await requestJson(url, "POST", {
      targetPerTrack: 2,
      poolTarget: 24,
      includeAi: true,
      aiBudgetUsd: 5,
      aiCostConfirmed: true,
    });

    expect(rejected.status).toBe(400);
    expect(rejected.json.detail).toBe("ai_budget_confirmation_required");
    expect(accepted.status).toBe(200);
    expect(preparations).toHaveLength(1);
  });
});

function createRemote(
  overrides: Partial<RemoteServerOptions> = {},
): RemoteServer {
  return new RemoteServer({
    token: "test-token",
    staticRoot: process.cwd(),
    port: 0,
    getPlayerState: () => ({}),
    getBeatClockState: () => null,
    dispatchPlayerCommand: () => undefined,
    dispatchRemoteAction: () => undefined,
    openOutput: () => undefined,
    closeOutput: () => undefined,
    resetPlaybackSession: () => undefined,
    getDisplays: () => [],
    getLibraryClips: () => [],
    getRuntimePaths: () => ({}),
    refreshLibrary: () => undefined,
    deleteLibraryAsset: () => undefined,
    resolveMediaPath: () => null,
    ...overrides,
  });
}
