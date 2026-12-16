import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { TrackMultiSelect } from "./TrackMultiSelect";

describe("TrackMultiSelect", () => {
  it("renders song title and artist as a clean two-level row", () => {
    const markup = renderToStaticMarkup(
      <TrackMultiSelect
        choices={[
          {
            artist: "Anda Morts",
            canonicalTrackId: "canonical:arbeit",
            isCurrent: false,
            label: "Anda Morts - Arbeit",
            origins: ["event-set"],
            title: "Arbeit",
            trackIds: [],
          },
        ]}
        messages={de}
        selectedIds={[]}
        onChange={vi.fn()}
      />,
    );

    expect(markup).toContain('class="track-choice-copy"');
    expect(markup).toContain('class="track-choice-artist"');
    expect(markup.indexOf("Arbeit")).toBeLessThan(markup.indexOf("Anda Morts"));
  });
});
