import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { AutopilotSetProgress } from "./AutopilotSetProgress";

describe("AutopilotSetProgress", () => {
  it("shows missing clips and ready-to-queue clips", () => {
    const markup = renderToStaticMarkup(
      <AutopilotSetProgress
        messages={de}
        progress={{
          libraryProgress: 0.5,
          libraryReadyCount: 4,
          libraryDurationSeconds: 240,
          missingCount: 6,
          missingDurationSeconds: 480,
          playlistProgress: 0.25,
          playlistQueuedCount: 2,
          playlistDurationSeconds: 120,
          targetCount: 8,
          targetDurationSeconds: 600,
          waitingCount: 2,
        }}
      />,
    );

    expect(markup).toContain("8 Min. fehlen noch");
    expect(markup).toContain(de.operations.autopilotSetProgressMissing);
    expect(markup).toContain(">8m<");
    expect(markup).toContain(">2m/10m<");
  });

  it("does not show zero-denominator progress before a target exists", () => {
    const markup = renderToStaticMarkup(
      <AutopilotSetProgress
        messages={de}
        progress={{
          libraryProgress: 0,
          libraryReadyCount: 8,
          libraryDurationSeconds: 960,
          missingCount: 0,
          missingDurationSeconds: 0,
          playlistProgress: 0,
          playlistQueuedCount: 3,
          playlistDurationSeconds: 360,
          targetCount: 0,
          targetDurationSeconds: 0,
          waitingCount: 5,
        }}
      />,
    );

    expect(markup).toContain(de.operations.autopilotSetProgressIdle);
    expect(markup).toContain(">8<");
    expect(markup).toContain(">3<");
    expect(markup).not.toContain("8/0");
    expect(markup).not.toContain("3/0");
    expect(markup).not.toContain("0/0");
  });

  it("shows full coverage by minutes when clip count target is met", () => {
    const markup = renderToStaticMarkup(
      <AutopilotSetProgress
        messages={de}
        progress={{
          libraryDurationSeconds: 7200,
          libraryProgress: 1,
          libraryReadyCount: 160,
          missingCount: 0,
          missingDurationSeconds: 0,
          playlistDurationSeconds: 7200,
          playlistProgress: 1,
          playlistQueuedCount: 160,
          targetCount: 160,
          targetDurationSeconds: 7200,
          waitingCount: 0,
        }}
      />,
    );

    expect(markup).toContain("Playlist 120/120 Min.");
    expect(markup).toContain(">120m/120m<");
  });
});
