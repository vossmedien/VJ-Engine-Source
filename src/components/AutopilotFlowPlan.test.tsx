import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { AutopilotFlowPlan } from "./AutopilotFlowPlan";

describe("AutopilotFlowPlan", () => {
  it("explains the unified discovery, AI, and playlist preparation flow", () => {
    const markup = renderToStaticMarkup(
      <AutopilotFlowPlan
        aiClipCount={5}
        aiEnabled={true}
        discoveryClipCount={40}
        discoverySourceCount={2}
        messages={de}
        runtimeMinutes={120}
        totalClipCount={45}
      />,
    );

    expect(markup).toContain(de.operations.autopilotFlowTitle);
    expect(markup).toContain(de.operations.autopilotFlowSourcesTitle);
    expect(markup).toContain("2 Quellen liefern bis zu 40 Videos.");
    expect(markup).toContain(de.operations.autopilotFlowAiTitle);
    expect(markup).toContain("5 KI-Clips werden aus den Motiven vorbereitet.");
    expect(markup).toContain(de.operations.autopilotFlowPlaylistTitle);
    expect(markup).toContain(
      "45 Clips werden für ca. 120 Minuten vorbereitet.",
    );
  });

  it("removes the AI step when Google AI is off", () => {
    const markup = renderToStaticMarkup(
      <AutopilotFlowPlan
        aiClipCount={0}
        aiEnabled={false}
        discoveryClipCount={40}
        discoverySourceCount={1}
        messages={de}
        runtimeMinutes={120}
        totalClipCount={40}
      />,
    );

    expect(markup).not.toContain(de.operations.autopilotFlowAiTitle);
    expect(markup).not.toContain(de.operations.autopilotFlowAiDisabled);
    expect(markup).toContain(de.operations.autopilotFlowSourcesTitle);
    expect(markup).toContain(de.operations.autopilotFlowPlaylistTitle);
  });
});
