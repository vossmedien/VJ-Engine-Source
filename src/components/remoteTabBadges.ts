import { formatMessage, type Messages } from "../i18n";

export function remoteMediaTabBadge({
  label,
  libraryCount,
  messages,
  playlistCount,
}: {
  label: string;
  libraryCount: number;
  messages: Messages;
  playlistCount: number;
}): { accessibleLabel: string; meta: string } {
  return {
    accessibleLabel: formatMessage(messages.remote.mediaTabLabel, {
      label,
      library: libraryCount,
      playlist: playlistCount,
    }),
    meta: `${playlistCount}/${libraryCount}`,
  };
}
