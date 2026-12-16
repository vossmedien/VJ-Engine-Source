import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { OperationsRunway } from "./OperationsRunway";

describe("OperationsRunway", () => {
  it("asks for a source instead of showing a runnable clip plan", () => {
    const markup = renderToStaticMarkup(
      <OperationsRunway
        activeSourceCount={0}
        activeTab="autopilot"
        aiRunning={false}
        autopilotClipCount={40}
        discoveryRunning={false}
        eventRunning={false}
        latestAiJob={null}
        latestEventRun={null}
        latestRun={null}
        messages={de}
        uploadSession={null}
        onChange={() => undefined}
      />,
    );

    expect(markup).toContain(de.operations.runwayAutopilotNeedsSource);
    expect(markup).toContain(de.operations.status.needsAction);
    expect(markup).toContain("needsAction");
    expect(markup).not.toContain("0 Quellen · 40 Videos geplant");
  });

  it("shows the planned clip count once at least one source is active", () => {
    const markup = renderToStaticMarkup(
      <OperationsRunway
        activeSourceCount={2}
        activeTab="autopilot"
        aiRunning={false}
        autopilotClipCount={40}
        discoveryRunning={false}
        eventRunning={false}
        latestAiJob={null}
        latestEventRun={null}
        latestRun={null}
        messages={de}
        uploadSession={null}
        onChange={() => undefined}
      />,
    );

    expect(markup).toContain("2 Quellen · 40 Videos geplant");
    expect(markup).toContain(de.operations.status.ready);
    expect(markup).not.toContain(de.operations.status.needsAction);
  });

  it("shows the full autopilot target including AI clips", () => {
    const markup = renderToStaticMarkup(
      <OperationsRunway
        activeSourceCount={2}
        activeTab="autopilot"
        aiRunning={false}
        autopilotClipCount={45}
        discoveryRunning={false}
        eventRunning={false}
        latestAiJob={null}
        latestEventRun={null}
        latestRun={null}
        messages={de}
        uploadSession={null}
        onChange={() => undefined}
      />,
    );

    expect(markup).toContain("2 Quellen · 45 Videos geplant");
  });

  it("shows direct cancel actions for running operation lanes", () => {
    const markup = renderToStaticMarkup(
      <OperationsRunway
        activeSourceCount={2}
        activeTab="autopilot"
        aiRunning
        autopilotClipCount={45}
        discoveryRunning
        eventRunning={false}
        latestAiJob={fakeAiJob()}
        latestEventRun={null}
        latestRun={fakeCuratorRun()}
        messages={de}
        uploadSession={null}
        onCancelAi={() => undefined}
        onCancelAutopilot={() => undefined}
        onChange={() => undefined}
      />,
    );

    expect(markup).toContain("operations-runway-cancel");
    expect(markup).toContain(
      `aria-label="${de.operations.cancelRun}: ${de.operations.tabAutopilot}"`,
    );
    expect(markup).toContain(
      `aria-label="${de.operations.cancelRun}: ${de.operations.tabAi}"`,
    );
  });

  it("shows when a runway cancel action is already pending", () => {
    const markup = renderToStaticMarkup(
      <OperationsRunway
        activeSourceCount={1}
        activeTab="autopilot"
        aiRunning={false}
        autopilotClipCount={40}
        cancelling
        discoveryRunning
        eventRunning={false}
        latestAiJob={null}
        latestEventRun={null}
        latestRun={fakeCuratorRun()}
        messages={de}
        uploadSession={null}
        onCancelAutopilot={() => undefined}
        onChange={() => undefined}
      />,
    );

    expect(markup).toContain(de.operations.cancelRunPending);
    expect(markup).toContain("operations-runway-cancel cancelling");
    expect(markup).toContain('aria-busy="true"');
  });
});

function fakeCuratorRun(): CuratorRunStatus {
  return {
    createdAt: "2026-07-04T10:00:00.000Z",
    id: "curator_1",
    providers: ["youtube"],
    status: "running",
    style: "techno",
  };
}

function fakeAiJob(): AiVideoJobStatus {
  return {
    aspectRatio: "16:9",
    createdAt: "2026-07-04T10:00:00.000Z",
    estimatedCostUsd: 0,
    id: "aivideo_1",
    mock: true,
    model: "mock",
    playNext: false,
    prompt: "club crowd",
    providerId: "ai-google",
    seconds: 8,
    source: "manual",
    status: "running",
  };
}
