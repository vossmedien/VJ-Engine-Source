import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { RemoteTrackLinkEditorDialog } from "./RemoteTrackLinkEditorDialog";

describe("RemoteTrackLinkEditorDialog accessibility", () => {
  it("gives the icon-only close button an accessible name and tooltip", () => {
    const markup = renderToStaticMarkup(
      <RemoteTrackLinkEditorDialog
        clip={{
          assetId: "asset-1",
          durationSeconds: 120,
          id: "clip-1",
          source: "provider",
          src: "/media/clip-1.mp4",
          title: "Clip 1",
        }}
        messages={de}
        token="token"
        onClose={() => undefined}
        onSaved={() => undefined}
      />,
    );

    document.body.innerHTML = markup;
    const closeButton = document.querySelector<HTMLButtonElement>(
      ".track-link-editor-heading button",
    );

    expect(closeButton?.getAttribute("aria-label")).toBe(de.library.cancel);
    expect(closeButton?.getAttribute("title")).toBe(de.library.cancel);
  });
});
