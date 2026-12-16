export type RemoteQueueMode = "playlist" | "library";
export type RemoteLibraryFilter =
  "ready" | "all" | "youtube" | "ai" | "stock" | "uploads" | "review";

export type RemoteQueuePreferences = {
  filterId: RemoteLibraryFilter;
  librarySearchQuery: string;
  mode: RemoteQueueMode;
  playlistSearchQuery: string;
};

type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

const MODE_KEY = "vj-engine.remote.queue.mode";
const FILTER_KEY = "vj-engine.remote.queue.filter";
const SEARCH_KEY = "vj-engine.remote.queue.search";
const LIBRARY_SEARCH_KEY = "vj-engine.remote.queue.library-search";
const PLAYLIST_SEARCH_KEY = "vj-engine.remote.queue.playlist-search";

const DEFAULT_PREFERENCES: RemoteQueuePreferences = {
  filterId: "ready",
  librarySearchQuery: "",
  mode: "playlist",
  playlistSearchQuery: "",
};

export const remoteLibraryFilters: RemoteLibraryFilter[] = [
  "ready",
  "all",
  "youtube",
  "ai",
  "stock",
  "uploads",
  "review",
];

export function readRemoteQueuePreferences(
  storage = safeLocalStorage(),
): RemoteQueuePreferences {
  if (!storage) {
    return DEFAULT_PREFERENCES;
  }

  const mode = storage.getItem(MODE_KEY);
  const filterId = storage.getItem(FILTER_KEY);
  const legacySearchQuery = storage.getItem(SEARCH_KEY) ?? "";
  const librarySearchQuery =
    storage.getItem(LIBRARY_SEARCH_KEY) ?? legacySearchQuery;
  const playlistSearchQuery =
    storage.getItem(PLAYLIST_SEARCH_KEY) ?? legacySearchQuery;

  return {
    filterId: isRemoteLibraryFilter(filterId) ? filterId : "ready",
    librarySearchQuery: librarySearchQuery.slice(0, 120),
    mode: isRemoteQueueMode(mode) ? mode : "playlist",
    playlistSearchQuery: playlistSearchQuery.slice(0, 120),
  };
}

export function writeRemoteQueuePreferences(
  preferences: RemoteQueuePreferences,
  storage = safeLocalStorage(),
): void {
  if (!storage) {
    return;
  }

  storage.setItem(MODE_KEY, preferences.mode);
  storage.setItem(FILTER_KEY, preferences.filterId);
  storage.setItem(
    LIBRARY_SEARCH_KEY,
    preferences.librarySearchQuery.slice(0, 120),
  );
  storage.setItem(
    PLAYLIST_SEARCH_KEY,
    preferences.playlistSearchQuery.slice(0, 120),
  );
}

function isRemoteQueueMode(value: string | null): value is RemoteQueueMode {
  return value === "playlist" || value === "library";
}

function isRemoteLibraryFilter(
  value: string | null,
): value is RemoteLibraryFilter {
  return remoteLibraryFilters.includes(value as RemoteLibraryFilter);
}

function safeLocalStorage(): PreferenceStorage | null {
  if (typeof localStorage === "undefined") {
    return null;
  }

  try {
    return localStorage;
  } catch {
    return null;
  }
}
