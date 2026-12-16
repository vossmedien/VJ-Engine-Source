import type { LibraryTrackChoiceCatalog } from "./libraryTrackLinkTypes";
import {
  readLibraryTrackLinkState,
  replaceManualLibraryTrackLinks,
} from "./libraryTrackLinkManagement";

export function createLibraryTrackLinkRuntime({
  getCatalog,
  refreshLibrary,
  runtimeRoot,
}: {
  getCatalog: () => Promise<LibraryTrackChoiceCatalog>;
  refreshLibrary: () => unknown;
  runtimeRoot: string;
}) {
  return {
    getLibraryTrackLinks: (assetId: string) =>
      readLibraryTrackLinkState(runtimeRoot, assetId),
    updateLibraryTrackLinks: async (assetId: string, update: unknown) => {
      const result = replaceManualLibraryTrackLinks(
        runtimeRoot,
        assetId,
        update,
        (await getCatalog()).choices,
      );
      refreshLibrary();
      return result;
    },
  };
}
