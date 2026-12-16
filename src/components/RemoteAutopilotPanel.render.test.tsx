import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { RemoteAutopilotPanel } from "./RemoteAutopilotPanel";

describe("RemoteAutopilotPanel", () => {
  it("keeps search motifs visible and AI-only controls hidden", () => {
    const markup = renderToStaticMarkup(
      <RemoteAutopilotPanel
        beatClockState={null}
        libraryClips={[]}
        messages={de}
        playlistClips={[]}
        token="test-token"
      />,
    );

    expect(markup).toContain(de.operations.discoveryStyle);
    expect(markup).toContain(de.operations.autopilotSourceMix);
    expect(markup).toContain(de.operations.autopilotSourceMixHint);
    expect(markup).toContain(de.operations.autopilotDurationMinutes);
    expect(markup).toContain(de.operations.autopilotSetProgressTitle);
    expect(markup).toContain(de.operations.autopilotReadinessTitle);
    expect(markup).toContain(de.operations.autopilotReadinessLoadingTitle);
    expect(markup).toContain(de.operations.aiUseSongContext);
    expect(markup).toContain(de.operations.promptPreview);
    expect(markup).toContain(de.operations.autopilotSearchThemes);
    expect(markup).toContain(de.operations.autopilotLoadingSources);
    expect(markup).not.toContain(de.operations.autopilotStartBlocked);
    expect(markup).not.toContain(de.operations.autopilotThemes);
    expect(markup).toContain(de.operations.autopilotAddTheme);
    expect(markup).not.toContain(`>${de.operations.eventMock}<`);
    expect(markup).not.toContain(de.operations.autopilotBudget);
  });

  it("keeps the start card before deep planning details on phone", () => {
    const markup = renderToStaticMarkup(
      <RemoteAutopilotPanel
        beatClockState={null}
        libraryClips={[]}
        messages={de}
        playlistClips={[]}
        token="test-token"
      />,
    );

    expect(markup.indexOf(de.operations.autopilotReadinessTitle)).toBeLessThan(
      markup.indexOf(de.operations.autopilotLoadingSources),
    );
    expect(markup.indexOf(de.operations.autopilotLoadingSources)).toBeLessThan(
      markup.indexOf(de.operations.autopilotSetProgressTitle),
    );
    expect(markup.indexOf(de.operations.autopilotLoadingSources)).toBeLessThan(
      markup.indexOf(de.operations.autopilotFlowTitle),
    );
  });

  it("labels automatically calculated phone plan numbers", () => {
    const markup = renderToStaticMarkup(
      <RemoteAutopilotPanel
        beatClockState={null}
        libraryClips={[]}
        messages={de}
        playlistClips={[]}
        token="test-token"
      />,
    );

    expect(markup).toContain("remote-autopilot-summary");
    expect(markup).toContain(`<strong>160</strong>`);
    expect(markup).toContain(de.operations.targetCount);
    expect(markup).toContain(de.operations.autopilotAutoCalculated);
    expect(markup).toContain(`${de.operations.maxDownloads}: 200`);
    expect(markup).not.toContain(`<strong>8</strong>`);
  });
});
