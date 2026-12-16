import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import type { MediaClip } from "../lib/player";
import {
  RemoteHeader,
  RemoteNowSummary,
  RemoteQueueDeleteDialog,
  RemoteTabButton,
} from "./RemoteShellParts";
import { remoteMediaTabBadge } from "./remoteTabBadges";

describe("RemoteTabButton", () => {
  it("keeps media count badges out of the spoken tab label", () => {
    const markup = renderToStaticMarkup(
      <RemoteTabButton
        active={false}
        icon={<span />}
        label={de.remote.tabs.queue}
        meta="15/21"
        metaAccessibleLabel="Medien, 15 in Playlist, 21 in Bibliothek"
        onClick={() => undefined}
      />,
    );

    expect(markup).toContain(
      'aria-label="Medien, 15 in Playlist, 21 in Bibliothek"',
    );
    expect(markup).toContain('aria-selected="false"');
    expect(markup).toContain('role="tab"');
    expect(markup).toContain('tabindex="-1"');
    expect(markup).toContain('<strong aria-hidden="true">15/21</strong>');
  });

  it("builds a media badge from full playlist and library counts", () => {
    const badge = remoteMediaTabBadge({
      label: de.remote.tabs.queue,
      libraryCount: 21,
      messages: de,
      playlistCount: 15,
    });

    expect(badge.meta).toBe("15/21");
    expect(badge.accessibleLabel).toBe(
      "Medien, 15 in Playlist, 21 in Bibliothek",
    );
  });
});

describe("RemoteNowSummary", () => {
  it("renders the current clip with a poster preview", () => {
    const markup = renderToStaticMarkup(
      <RemoteNowSummary
        activeClip={fakeClip({ posterSrc: "/media/poster.jpg" })}
        countdownLabel="16 Beats · 0:08"
        countdownProgress={0.5}
        messages={de}
        nextClip={fakeClip({ id: "cue", title: "Cue Clip" })}
        transitionDurationMs={1800}
      />,
    );

    expect(markup).toContain("remote-now-summary");
    expect(markup).toContain("remote-now-poster");
    expect(markup).toContain("/media/poster.jpg");
    expect(markup).toContain(de.cockpit.now);
    expect(markup).toContain(de.cockpit.next);
    expect(markup).toContain('title="Current Clip"');
    expect(markup).toContain("Current Clip");
    expect(markup).toContain("Cue Clip");
    expect(markup).toContain("remote-now-transition");
    expect(markup).toContain("16 Beats · 0:08");
    expect(markup).toContain("scaleX(0.5)");
  });

  it("keeps a stable preview slot when no clip is active", () => {
    const markup = renderToStaticMarkup(
      <RemoteNowSummary activeClip={null} messages={de} nextClip={null} />,
    );

    expect(markup).toContain("remote-now-poster");
    expect(markup).toContain(de.remote.noCurrentClip);
    expect(markup).not.toContain("--");
  });
});

describe("RemoteHeader", () => {
  it("exposes a global new-session action on the phone remote", () => {
    const markup = renderToStaticMarkup(
      <RemoteHeader
        connected={true}
        messages={de}
        onResetSession={() => undefined}
      />,
    );

    expect(markup).toContain("remote-header-reset");
    expect(markup).toContain(de.queue.newSession);
    expect(markup).toContain(de.remote.statusOnline);
  });
});

describe("RemoteQueueDeleteDialog", () => {
  it("keeps playlist delete choices when removing from the phone queue", () => {
    const markup = renderToStaticMarkup(
      <RemoteQueueDeleteDialog
        clip={fakeClip()}
        deleting={false}
        messages={de}
        source="playlist"
        onCancel={() => undefined}
        onDeleteLibrary={() => undefined}
        onRemovePlaylist={() => undefined}
      />,
    );

    expect(markup).toContain(de.queue.deleteOnlyPlaylist);
    expect(markup).toContain(de.queue.deleteFromLibrary);
    expect(markup).toContain(de.queue.deleteDialogBody);
    expect(markup).toContain('aria-modal="true"');
  });

  it("uses a library-only confirmation from the phone library", () => {
    const markup = renderToStaticMarkup(
      <RemoteQueueDeleteDialog
        clip={fakeClip()}
        deleting={false}
        messages={de}
        source="library"
        onCancel={() => undefined}
        onDeleteLibrary={() => undefined}
        onRemovePlaylist={() => undefined}
      />,
    );

    expect(markup).toContain(de.library.deleteClipConfirm);
    expect(markup).toContain(de.queue.deleteFromLibrary);
    expect(markup).not.toContain(de.queue.deleteOnlyPlaylist);
    expect(markup).not.toContain(de.queue.deleteDialogBody);
  });
});

function fakeClip(overrides: Partial<MediaClip> = {}): MediaClip {
  return {
    durationSeconds: 120,
    id: "clip-current",
    providerId: "youtube",
    source: "provider",
    src: "/media/current.mp4",
    title: "Current Clip",
    ...overrides,
  };
}
