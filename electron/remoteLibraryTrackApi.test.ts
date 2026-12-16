import { afterEach, describe, expect, it } from "vitest";
import { LibraryTrackLinkConflictError } from "./libraryTrackLinkManagement";
import { RemoteServer, type RemoteServerOptions } from "./remoteServer";
import {
  registerInProcessRemote,
  requestJson,
  unregisterInProcessRemote,
} from "./remoteServerInProcessHarness.testUtils";

describe("Remote library track API", () => {
  let remote: RemoteServer | null = null;

  afterEach(async () => {
    unregisterInProcessRemote(remote);
    await remote?.stop();
    remote = null;
  });

  it("requires the full token and reports revision conflicts as 409", async () => {
    const current = { assetId: "asset_linked", revision: 2, links: [] };
    remote = createRemote({
      getLibraryTrackCatalog: () => ({ generatedAt: "now", choices: [] }),
      getLibraryTrackLinks: () => current,
      updateLibraryTrackLinks: () => {
        throw new LibraryTrackLinkConflictError(current);
      },
    });
    const baseUrl = registerInProcessRemote(remote);
    const catalogPath = `${baseUrl}/api/library/track-catalog`;
    const linkPath = `${baseUrl}/api/library/assets/asset_linked/track-links`;

    const unauthorized = await requestJson(catalogPath, "GET");
    const catalog = await requestJson(`${catalogPath}?token=test-token`, "GET");
    const conflict = await requestJson(`${linkPath}?token=test-token`, "PUT", {
      canonicalTrackIds: [],
      revision: 1,
    });

    expect(unauthorized.status).toBe(401);
    expect(catalog.status).toBe(200);
    expect(conflict.status).toBe(409);
    expect(conflict.json).toMatchObject({
      error: "track_link_revision_conflict",
      current,
    });
  });
});

function createRemote(overrides: Partial<RemoteServerOptions>): RemoteServer {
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
