export type LibraryTrackLinkSourceKind = "manual" | "automatic" | "bundle";

export type LibraryTrackLinkSource = {
  id: string;
  kind: LibraryTrackLinkSourceKind;
  score: number;
  createdFrom?: string;
};

export type LibraryTrackLink = {
  canonicalTrackId: string;
  title: string;
  artist: string;
  label: string;
  trackIds: string[];
  sources: LibraryTrackLinkSource[];
  manual: boolean;
  automatic: boolean;
};

export type LibraryTrackChoiceOrigin =
  | "current"
  | "event-set"
  | "manual-setlist"
  | "playlist-curator"
  | "dj-source"
  | "spotify"
  | "shazamkit"
  | "catalog";

export type LibraryTrackChoice = {
  canonicalTrackId: string;
  title: string;
  artist: string;
  label: string;
  trackIds: string[];
  origins: LibraryTrackChoiceOrigin[];
  isCurrent: boolean;
};

export type LibraryTrackChoiceCatalog = {
  generatedAt: string;
  choices: LibraryTrackChoice[];
};

export type LibraryTrackLinkState = {
  assetId: string;
  revision: number;
  links: LibraryTrackLink[];
};

export type LibraryTrackLinkUpdate = {
  canonicalTrackIds: string[];
  revision: number;
};

export type LibraryTrackLinkUpdateResult = LibraryTrackLinkState & {
  changed: boolean;
};

export type UploadTrackSelection = {
  canonicalTrackIds: string[];
};
