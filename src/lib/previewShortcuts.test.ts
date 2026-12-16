import { describe, expect, it, vi } from "vitest";
import { dismissPlaylistPreviews } from "./previewShortcuts";

describe("dismissPlaylistPreviews", () => {
  it("hides previews and removes focus until the pointer moves", () => {
    const preview = document.createElement("span");
    const button = document.createElement("button");
    preview.className = "clip-preview";
    preview.append(button);
    document.body.append(preview);
    button.focus();

    expect(document.activeElement).toBe(button);
    dismissPlaylistPreviews();
    expect(document.activeElement).not.toBe(button);
    expect(
      document.documentElement.classList.contains("clip-previews-suppressed"),
    ).toBe(true);

    document.dispatchEvent(new Event("pointermove"));
    expect(
      document.documentElement.classList.contains("clip-previews-suppressed"),
    ).toBe(false);

    preview.remove();
  });

  it("keeps unrelated controls focused while previews are hidden", () => {
    const button = document.createElement("button");
    document.body.append(button);
    button.focus();

    dismissPlaylistPreviews();
    expect(document.activeElement).toBe(button);

    document.dispatchEvent(new Event("pointermove"));
    button.remove();
  });

  it("stays hidden while the pointer still hovers a preview", () => {
    const preview = document.createElement("span");
    const query = vi.spyOn(document, "querySelector");
    query.mockReturnValue(preview);

    dismissPlaylistPreviews();
    document.dispatchEvent(new Event("pointermove"));
    expect(
      document.documentElement.classList.contains("clip-previews-suppressed"),
    ).toBe(true);

    query.mockReturnValue(null);
    document.dispatchEvent(new Event("pointermove"));
    expect(
      document.documentElement.classList.contains("clip-previews-suppressed"),
    ).toBe(false);
    query.mockRestore();
  });
});
