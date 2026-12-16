import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { SongContextFields } from "./SongContextFields";

describe("SongContextFields", () => {
  it("offers lyrics summaries as an explicit context source", () => {
    const markup = renderToStaticMarkup(
      <SongContextFields
        context={{
          enabled: true,
          source: "lyrics",
          summary: "dunkle Strophen, helle Euphorie",
        }}
        messages={de}
        variant="remote"
        onChange={() => undefined}
      />,
    );

    expect(markup).toContain(de.operations.aiSongContextSourceLyrics);
    expect(markup).toContain(de.operations.aiSongContextLyricsHint);
    expect(markup).toContain(de.operations.aiSongContextSummary);
    expect(markup).toContain("dunkle Strophen, helle Euphorie");
  });

  it("offers web metadata summaries as an explicit context source", () => {
    const markup = renderToStaticMarkup(
      <SongContextFields
        context={{
          enabled: true,
          source: "web",
          summary: "Pressekontext über kalte Warehouse-Stimmung",
        }}
        messages={de}
        variant="remote"
        onChange={() => undefined}
      />,
    );

    expect(markup).toContain(de.operations.aiSongContextSourceWeb);
    expect(markup).toContain(de.operations.aiSongContextWebHint);
    expect(markup).toContain("Pressekontext über kalte Warehouse-Stimmung");
  });
});
