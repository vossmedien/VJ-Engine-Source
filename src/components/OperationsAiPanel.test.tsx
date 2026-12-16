import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { OperationsAiPanel } from "./OperationsAiPanel";

describe("OperationsAiPanel", () => {
  it("shows a pending cancellation state for running AI jobs", () => {
    const markup = renderPanel({
      cancelling: true,
      running: true,
    });

    expect(markup).toContain(de.operations.cancelRunPending);
    expect(markup).toContain("ops-button secondary danger cancelling");
    expect(markup).toContain('aria-busy="true"');
  });

  it("shows optional song context controls for prompt generation", () => {
    const markup = renderPanel({
      songContext: {
        artist: "DJ Beispiel",
        enabled: true,
        genre: "Techno",
        source: "track",
        summary: "dark chorus, euphoric release, crowd sings along",
        title: "Nachtfahrt",
      },
    });

    expect(markup).toContain(de.operations.aiUseSongContext);
    expect(markup).toContain(de.operations.aiSongContextSourceLyrics);
    expect(markup).toContain(de.operations.aiSongContextSourceTrack);
    expect(markup).toContain(de.operations.aiSongContextSourceLive);
    expect(markup).toContain(de.operations.aiSongContextTrackTitle);
    expect(markup).toContain(de.operations.aiSongContextSummary);
    expect(markup).toContain("dark chorus");
    expect(markup).toContain("Nachtfahrt");
    expect(markup).toContain(de.operations.promptPreview);
    expect(markup).toContain(de.operations.promptPreviewSongContext);
    expect(markup).toContain("full generated prompt");
  });
});

function renderPanel(
  overrides: Partial<Parameters<typeof OperationsAiPanel>[0]> = {},
): string {
  return renderToStaticMarkup(
    <OperationsAiPanel
      aiCamera="handheld"
      aiLighting="club"
      aiStyle="photoreal"
      cancelling={false}
      includeLiveContext={true}
      latestAiJob={null}
      messages={de}
      mockPending={false}
      playNext={true}
      prompt={de.operations.aiDefaultPrompt}
      promptPreview="full generated prompt"
      realPending={false}
      running={false}
      seconds={8}
      songContext={{ enabled: false, summary: "" }}
      onAiCameraChange={noop}
      onAiLightingChange={noop}
      onAiStyleChange={noop}
      onCancel={noop}
      onIncludeLiveContextChange={noop}
      onPlayNextChange={noop}
      onPromptChange={noop}
      onSecondsChange={noop}
      onSongContextChange={noop}
      onStart={noop}
      {...overrides}
    />,
  );
}

function noop(): void {
  return undefined;
}
