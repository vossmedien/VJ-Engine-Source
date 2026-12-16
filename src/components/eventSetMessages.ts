import type { Locale } from "../i18n";

const messages = {
  de: {
    nav: "Shows",
    description: "Playlist auswählen, Visuals vorbereiten und Show starten.",
    curator: "Playlist Curator",
    connect: "Curator verbinden",
    disconnect: "Trennen",
    sync: "Playlists laden",
    disconnected: "Nicht verbunden",
    connected: "Verbunden",
    noSets: "Noch keine Playlists für Shows synchronisiert",
    selectSet: "Playlist",
    tracks: "Tracks",
    version: "Version",
    activate: "Für Show auswählen",
    manual: "Offline / Manuell",
    spotify: "Spotify Live",
    current: "Aktuell",
    next: "Nächstes",
    fallback: "Gemeinsamer Pool",
    exact: "Exakte Zuordnung",
    stale: "Neuere Version verfügbar",
    prepare: "Visuals vorbereiten",
    resume: "Fortsetzen",
    cancel: "Abbrechen",
    targetPerTrack: "Visuals je Track",
    poolTarget: "Gemeinsamer Pool",
    includeAi: "Google KI zulassen",
    aiBudget: "KI-Budget (USD)",
    confirmCost: "Kosten ausdrücklich bestätigen",
    coverage: "Track-Abdeckung",
    pool: "Pool",
    offlineReady: "Offline bereit",
    start: "Set starten",
    pause: "Pause",
    continue: "Weiter",
    previous: "Zurück",
    forward: "Vor",
    remaining: "Restzeit",
    unavailable: "Nicht verfügbar",
    error: "Show-Fehler",
    errors: {
      INVALID_BODY: "Die Anfrage war ungültig. Bitte erneut versuchen.",
      SPOTIFY_RATE_LIMITED:
        "Spotify ist vorübergehend ausgelastet. Bitte später erneut versuchen.",
      VJ_SPOTIFY_NO_DEVICE:
        "Kein aktives Spotify-Gerät. Spotify öffnen und erneut versuchen.",
      VJ_SPOTIFY_RESTRICTED:
        "Diese Aktion ist am aktuellen Anfang oder Ende der Spotify-Warteschlange nicht möglich.",
    },
  },
  en: {
    nav: "Shows",
    description: "Choose a playlist, prepare visuals, and start the show.",
    curator: "Playlist Curator",
    connect: "Connect Curator",
    disconnect: "Disconnect",
    sync: "Load playlists",
    disconnected: "Not connected",
    connected: "Connected",
    noSets: "No playlists synchronized for shows yet",
    selectSet: "Playlist",
    tracks: "Tracks",
    version: "Version",
    activate: "Choose for show",
    manual: "Offline / Manual",
    spotify: "Spotify Live",
    current: "Current",
    next: "Next",
    fallback: "Shared pool",
    exact: "Exact match",
    stale: "Newer version available",
    prepare: "Prepare visuals",
    resume: "Resume",
    cancel: "Cancel",
    targetPerTrack: "Visuals per track",
    poolTarget: "Shared pool",
    includeAi: "Allow Google AI",
    aiBudget: "AI budget (USD)",
    confirmCost: "Explicitly confirm cost",
    coverage: "Track coverage",
    pool: "Pool",
    offlineReady: "Offline ready",
    start: "Start set",
    pause: "Pause",
    continue: "Resume",
    previous: "Previous",
    forward: "Next",
    remaining: "Remaining",
    unavailable: "Unavailable",
    error: "Show error",
    errors: {
      INVALID_BODY: "The request was invalid. Please try again.",
      SPOTIFY_RATE_LIMITED:
        "Spotify is temporarily rate limited. Please try again later.",
      VJ_SPOTIFY_NO_DEVICE:
        "No active Spotify device. Open Spotify and try again.",
      VJ_SPOTIFY_RESTRICTED:
        "This action is unavailable at the current start or end of the Spotify queue.",
    },
  },
} as const;

const errorAliases = {
  "No active Spotify device. Open Spotify and try again.":
    "VJ_SPOTIFY_NO_DEVICE",
  "Spotify cannot perform this action in the current playback state.":
    "VJ_SPOTIFY_RESTRICTED",
} as const;

export function eventSetMessages(locale: Locale) {
  return messages[locale];
}

export function eventSetErrorMessage(locale: Locale, error: string): string {
  const errors = messages[locale].errors as Record<string, string>;
  const directCode = Object.keys(errors).find((code) => error.includes(code));
  const aliasCode = Object.entries(errorAliases).find(([message]) =>
    error.includes(message),
  )?.[1];
  return errors[directCode ?? aliasCode ?? ""] ?? error;
}
