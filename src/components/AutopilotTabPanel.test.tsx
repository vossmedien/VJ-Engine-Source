import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { computeAutopilotPlan } from "../lib/autopilotPlan";
import { computeAutopilotSetProgress } from "../lib/autopilotSetProgress";
import type { MediaClip } from "../lib/player";
import { AutopilotTabPanel } from "./AutopilotTabPanel";

type AutopilotTabPanelProps = Parameters<typeof AutopilotTabPanel>[0];

const plan = computeAutopilotPlan({
  runtimeMinutes: 120,
  minDurationSeconds: 45,
  maxDurationSeconds: 420,
});

describe("AutopilotTabPanel", () => {
  it("shows the session plan with active sources and downloads", () => {
    const markup = renderPanel({
      activeSourceCount: 1,
      selectedProviderIds: ["youtube"],
    });

    expect(markup).toContain(de.operations.autopilotStateReady);
    expect(markup).toContain(de.operations.autopilotSelectedSources);
    expect(markup).toContain(de.operations.autopilotSourceMix);
    expect(markup).toContain(de.operations.autopilotSourceMixHint);
    expect(markup).toContain("YouTube");
    expect(markup).toContain(de.operations.targetCount);
    expect(markup).toContain("160");
    expect(markup).toContain(de.operations.maxDownloads);
    expect(markup).toContain("200");
    expect(markup).toContain(de.operations.autopilotAutoCalculated);
    expect(markup).toContain(de.operations.autopilotSetProgressTitle);
    expect(markup).toContain(de.operations.promptPreview);
    expect(markup).toContain("techno crowd, club crowd");
  });

  it("shows discovery and AI as one planned source mix", () => {
    const markup = renderPanel({
      activeSourceCount: 2,
      aiClipCount: 5,
      aiConfigured: true,
      aiEnabled: true,
      selectedProviderIds: ["youtube"],
      totalAiCost: 4,
    });

    expect(markup).toContain(de.operations.autopilotBreakdown);
    expect(markup).toContain(de.operations.autopilotDiscoveryClips);
    expect(markup).toContain(de.operations.autopilotAiClips);
    expect(markup).toContain(de.operations.autopilotActiveSources);
    expect(markup).toContain(
      `<em>${de.operations.targetCount}</em><strong>165</strong>`,
    );
    expect(markup).toContain(de.operations.autopilotSourceTypeAi);
  });

  it("labels enabled AI mock mode as free test mode", () => {
    const markup = renderPanel({
      activeSourceCount: 2,
      aiClipCount: 5,
      aiConfigured: true,
      aiEnabled: true,
      eventMock: true,
      selectedProviderIds: ["youtube"],
      totalAiCost: 0,
    });

    expect(markup).toContain(de.operations.autopilotFreeCostLabel);
    expect(markup).toContain(de.operations.autopilotFreeCostValue);
    expect(markup).not.toContain("$0.00 / $10.00");
  });

  it("shows the remaining local AI session budget for paid autopilot", () => {
    const markup = renderPanel({
      activeSourceCount: 2,
      aiBudget: fakeBudget(),
      aiClipCount: 5,
      aiConfigured: true,
      aiEnabled: true,
      eventMock: false,
      selectedProviderIds: ["youtube"],
      totalAiCost: 4,
    });

    expect(markup).toContain("ai-budget-summary");
    expect(markup).toContain("$8.20");
    expect(markup).toContain("$10.00");
  });

  it("shows a paused Google AI state when the provider budget is blocked", () => {
    const markup = renderPanel({
      activeSourceCount: 1,
      aiBudget: fakeBudget({
        providerBlocked: true,
        providerBlockReason: "spend-cap",
        remainingSessionUsd: 0,
      }),
      aiClipCount: 5,
      aiConfigured: true,
      aiEnabled: true,
      eventMock: false,
      selectedProviderIds: ["youtube"],
      totalAiCost: 4,
    });

    expect(markup).toContain(de.operations.aiProviderSpendCapTitle);
    expect(markup).toContain(de.operations.aiProviderSpendCapDetail);
    expect(markup).toContain(de.operations.aiProviderBillingAction);
    expect(markup).toContain('href="https://ai.studio/billing"');
    expect(markup).toContain("$0.00");
    expect(markup).not.toContain(de.operations.autopilotAiClips);
  });

  it("keeps search motifs visible and AI-only controls hidden", () => {
    const markup = renderPanel({
      activeSourceCount: 1,
      aiConfigured: true,
      aiEnabled: false,
      selectedProviderIds: ["youtube"],
    });

    expect(markup).toContain(de.operations.autopilotActiveSources);
    expect(markup).toContain(de.operations.autopilotSearchThemes);
    expect(markup).not.toContain(de.operations.autopilotNoAiCost);
    expect(markup).not.toContain(de.operations.autopilotBudget);
    expect(markup).not.toContain(de.operations.autopilotAiClips);
    expect(markup).not.toContain(de.operations.autopilotThemes);
    expect(markup).not.toContain(de.operations.aiUploadReferenceImage);
    expect(markup).not.toContain(`>${de.operations.eventMock}<`);
  });

  it("shows reference photo controls per AI motif", () => {
    const markup = renderPanel({
      activeSourceCount: 2,
      aiClipCount: 5,
      aiConfigured: true,
      aiEnabled: true,
      referenceImageBaseUrl: "http://127.0.0.1:5188",
      referenceImages: [fakeReferenceImage()],
      referenceImageToken: "remote-token",
      selectedProviderIds: ["youtube"],
      themeReferenceIds: [["airef_friend"]],
      totalAiCost: 0,
    });

    expect(markup).toContain(de.operations.aiUploadReferenceImage);
    expect(markup).toContain("autopilot-theme-image-button");
    expect(markup).toContain(
      "http://127.0.0.1:5188/api/ai-video/reference-images/airef_friend/file",
    );
  });

  it("shows song context as part of the autopilot theme setup", () => {
    const markup = renderPanel({
      activeSourceCount: 2,
      aiConfigured: true,
      aiEnabled: true,
      selectedProviderIds: ["youtube"],
      songContext: {
        artist: "DJ Beispiel",
        enabled: true,
        genre: "Techno",
        source: "track",
        summary: "lyrics summarize a sunrise after a dark club night",
        title: "Afterhour",
      },
    });

    expect(markup).toContain(de.operations.aiUseSongContext);
    expect(markup).toContain(de.operations.aiSongContextSourceLyrics);
    expect(markup).toContain(de.operations.aiSongContextSourceTrack);
    expect(markup).toContain(de.operations.aiSongContextSummary);
    expect(markup).toContain(de.operations.promptPreviewSongContext);
    expect(markup).toContain("sunrise after a dark club night");
    expect(markup).toContain("Afterhour");
  });

  it("shows provider types in the source mix", () => {
    const markup = renderPanel({
      activeSourceCount: 3,
      aiConfigured: true,
      aiEnabled: true,
      discoveryProviders: [
        fakeProvider({
          id: "local-folder",
          kind: "local",
          name: "Local Folder",
        }),
        fakeProvider({ id: "youtube", kind: "network", name: "YouTube" }),
        fakeProvider({ id: "pexels", kind: "stock", name: "Pexels" }),
      ],
      selectedProviderIds: ["local-folder", "youtube", "pexels"],
    });

    expect(markup).toContain(de.operations.autopilotSourceTypeLocal);
    expect(markup).toContain(de.operations.autopilotSourceTypeNetwork);
    expect(markup).toContain(de.operations.autopilotSourceTypeStock);
    expect(markup).toContain(de.operations.autopilotSourceTypeAi);
  });

  it("uses a clear blocked state when no source is active", () => {
    const markup = renderPanel({
      activeSourceCount: 0,
      discoveryProviders: [fakeProvider({ configured: false })],
      selectedProviderIds: [],
    });

    expect(markup).toContain(de.operations.autopilotStateNeedsSource);
    expect(markup).toContain(de.operations.autopilotNoSources);
    expect(markup).toContain(de.operations.remoteAutopilotSourceRequired);
  });

  it("shows a pending cancellation state on the direct cancel action", () => {
    const markup = renderPanel({
      activeSourceCount: 1,
      cancelling: true,
      running: true,
      selectedProviderIds: ["youtube"],
    });

    expect(markup).toContain(de.operations.cancelRunPending);
    expect(markup).toContain("ops-button secondary danger cancelling");
    expect(markup).toContain('aria-busy="true"');
  });
});

function renderPanel(overrides: Partial<AutopilotTabPanelProps> = {}): string {
  return renderToStaticMarkup(
    <AutopilotTabPanel
      activeSourceCount={0}
      aiBudget={null}
      aiClipCount={0}
      aiConfigured={false}
      aiEnabled={false}
      budgetExceeded={false}
      budgetUsd={10}
      cancelling={false}
      discoveryProviders={[fakeProvider()]}
      eventMock={true}
      eventPresetIds={["party"]}
      latestEventRun={null}
      latestRun={null}
      maxDuration={420}
      messages={de}
      minDuration={45}
      plan={plan}
      quality={0.35}
      rejectTerms="static,visualizer"
      referenceImageBaseUrl=""
      referenceImages={[]}
      referenceImageToken=""
      running={false}
      runtimeMinutes={120}
      selectedProviderIds={[]}
      setProgress={computeAutopilotSetProgress({
        libraryClips: [fakeClip("library-1")],
        playlistClips: [],
        targetCount: 40,
        targetDurationMinutes: 120,
      })}
      searchPreview="techno crowd, club crowd"
      style="techno crowd"
      songContext={{ enabled: false, summary: "" }}
      themes={["club crowd"]}
      themeReferenceIds={[[]]}
      totalAiCost={0}
      uploadingReferenceIndex={null}
      onAddTheme={noop}
      onAiEnabledChange={noop}
      onBudgetUsdChange={noop}
      onCancel={noop}
      onEventMockChange={noop}
      onMaxDurationChange={noop}
      onMinDurationChange={noop}
      onProviderToggle={noop}
      onQualityChange={noop}
      onRejectTermsChange={noop}
      onRemoveTheme={noop}
      onRuntimeMinutesChange={noop}
      onStart={noop}
      onStyleChange={noop}
      onSongContextChange={noop}
      onThemeChange={noop}
      onUploadThemeReference={noop}
      {...overrides}
    />,
  );
}

function fakeProvider(
  overrides: Partial<ProviderOpsStatus> = {},
): ProviderOpsStatus {
  return {
    configured: true,
    enabledByDefault: false,
    id: "youtube",
    kind: "network",
    name: "YouTube",
    requiresKey: false,
    ...overrides,
  };
}

function fakeBudget(
  overrides: Partial<AiVideoBudgetSummary> = {},
): AiVideoBudgetSummary {
  return {
    completedPaidUsd: 1,
    committedOrReservedUsd: 1.8,
    costPerSecondUsd: 0.1,
    failedPaidUsd: 0,
    maxJobCostUsd: 1.5,
    paidJobs: 2,
    providerBlocked: false,
    providerBlockReason: null,
    remainingSessionUsd: 8.2,
    reservedPaidUsd: 0.8,
    sessionBudgetUsd: 10,
    totalJobs: 3,
    updatedAt: "2026-07-06T12:00:00.000Z",
    ...overrides,
  };
}

function fakeClip(id: string): MediaClip {
  return {
    durationSeconds: 120,
    id,
    providerId: "youtube",
    source: "provider",
    src: `/cache/${id}.mp4`,
    title: id,
  };
}

function fakeReferenceImage(): AiReferenceImageStatus {
  return {
    createdAt: "2026-07-04T19:20:00.000Z",
    id: "airef_friend",
    mimeType: "image/png",
    name: "friend.png",
    sizeBytes: 10,
    src: "/api/ai-video/reference-images/airef_friend/file",
  };
}

function noop(): void {
  return undefined;
}
