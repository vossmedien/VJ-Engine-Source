import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import type { MediaClip } from "../lib/player";
import { LibraryDialogs } from "./LibraryDialogs";

describe("LibraryDialogs", () => {
  it("renders an in-app rename form for library clips", () => {
    const markup = renderToStaticMarkup(
      <LibraryDialogs
        dialog={{
          kind: "rename-clip",
          clip: clip(),
          initialValue: "Alter Titel",
        }}
        messages={de}
        pending={false}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
        onSubmitName={vi.fn()}
      />,
    );

    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-modal="true"');
    expect(markup).toContain(de.library.renameClip);
    expect(markup).toContain(de.library.clipTitlePrompt);
    expect(markup).toContain('value="Alter Titel"');
    expect(markup).toContain(de.library.save);
  });

  it("renders an alert dialog for destructive library deletion", () => {
    const markup = renderToStaticMarkup(
      <LibraryDialogs
        dialog={{ kind: "delete-clip", clip: clip() }}
        messages={de}
        pending={false}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
        onSubmitName={vi.fn()}
      />,
    );

    expect(markup).toContain('role="alertdialog"');
    expect(markup).toContain('aria-modal="true"');
    expect(markup).toContain(de.library.deleteClipConfirm);
    expect(markup).toContain("library-dialog-warning");
    expect(markup).toContain("Bibliotheksclip");
  });
});

function clip(): MediaClip {
  return {
    assetId: "asset-library-dialog",
    durationSeconds: 42,
    id: "asset-library-dialog",
    providerId: "youtube",
    source: "provider",
    src: "/media/asset-library-dialog.mp4",
    title: "Bibliotheksclip",
  };
}
