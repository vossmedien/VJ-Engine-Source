import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { AiBudgetSummaryCard } from "./AiBudgetSummaryCard";
import {
  RemoteAiButton,
  RemoteAiJobCard,
  RemoteAiPanel,
} from "./RemoteAiPanel";
import { fetchRemoteAiJson } from "./remoteAiRequests";

describe("RemoteAiPanel", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders a compact summary and collapsible settings", () => {
    const markup = renderToStaticMarkup(
      <RemoteAiPanel beatClockState={null} messages={de} token="test-token" />,
    );

    expect(markup).toContain("remote-ai-summary");
    expect(markup).toContain(de.operations.aiCost);
    expect(markup).toContain(de.operations.aiPlayNext);
    expect(markup).toContain(de.operations.aiLatestIdle);
    expect(markup).toContain("remote-ai-settings");
    expect(markup).toContain(de.operations.aiSettings);
    expect(markup).toContain(de.operations.aiSettingsHint);
    expect(markup).toContain(de.operations.aiReferenceImages);
    expect(markup).toContain(de.operations.aiUploadReferenceImage);
    expect(markup).toContain(de.operations.aiUseSongContext);
    expect(markup).toContain(de.operations.promptPreview);
    expect(markup).toContain(de.operations.promptPreviewPrompt);
  });

  it("renders the pending cancellation state for direct AI cancel actions", () => {
    const markup = renderToStaticMarkup(
      <RemoteAiButton
        busy
        danger
        disabled
        icon={<span />}
        label={de.operations.cancelRunPending}
        onClick={() => undefined}
      />,
    );

    expect(markup).toContain(de.operations.cancelRunPending);
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('class="danger cancelling"');
  });

  it("renders the active AI job with play-next context", () => {
    const markup = renderToStaticMarkup(
      <RemoteAiJobCard active job={fakeAiJob()} messages={de} />,
    );

    expect(markup).toContain("remote-ai-job-card active running");
    expect(markup).toContain("Club crowd yellow plush");
    expect(markup).toContain(de.operations.aiQueueNextOn);
    expect(markup).toContain(de.operations.latestAiJob);
  });

  it("renders the local AI budget summary", () => {
    const markup = renderToStaticMarkup(
      <AiBudgetSummaryCard budget={fakeAiBudget()} messages={de} />,
    );

    expect(markup).toContain("ai-budget-summary");
    expect(markup).toContain(de.operations.aiBudgetLedgerLabel);
    expect(markup).toContain(de.operations.aiBudgetLedgerHint);
    expect(markup).toContain("$8.20");
    expect(markup).toContain("$10.00");
    expect(markup).toContain(de.operations.status.completed);
  });

  it("renders provider spend-cap blocks in the budget summary", () => {
    const markup = renderToStaticMarkup(
      <AiBudgetSummaryCard
        budget={{
          ...fakeAiBudget(),
          failedPaidUsd: 6,
          providerBlocked: true,
          providerBlockReason: "spend-cap",
        }}
        messages={de}
      />,
    );

    expect(markup).toContain(de.operations.aiProviderSpendCapTitle);
    expect(markup).toContain(de.operations.aiProviderSpendCapDetail);
    expect(markup).toContain(de.operations.aiProviderBillingAction);
    expect(markup).toContain('href="https://ai.studio/billing"');
    expect(markup).toContain("$6.00");
  });

  it("explains remote API fetch failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("fetch failed")),
    );

    await expect(fetchRemoteAiJson("/api/ai-video/jobs", de)).rejects.toThrow(
      "Die lokale Remote-API konnte nicht erreicht werden (fetch failed).",
    );
  });

  it("explains local server HTTP errors with backend detail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "Google quota exceeded." }), {
          status: 502,
          statusText: "Bad Gateway",
        }),
      ),
    );

    await expect(fetchRemoteAiJson("/api/ai-video/jobs", de)).rejects.toThrow(
      "Die KI-Anfrage wurde vom lokalen Server abgelehnt (502): " +
        "Google quota exceeded.",
    );
  });
});

function fakeAiJob(): AiVideoJobStatus {
  return {
    aspectRatio: "16:9",
    createdAt: "2026-07-04T10:00:00.000Z",
    estimatedCostUsd: 0.8,
    id: "aivideo_1",
    mock: false,
    model: "gemini-omni-flash-preview",
    playNext: true,
    prompt: "Club crowd yellow plush",
    providerId: "ai-google",
    seconds: 8,
    source: "manual",
    status: "running",
    title: "Club crowd yellow plush",
  };
}

function fakeAiBudget(): AiVideoBudgetSummary {
  return {
    completedPaidUsd: 1.8,
    committedOrReservedUsd: 1.8,
    costPerSecondUsd: 0.1,
    failedPaidUsd: 0,
    maxJobCostUsd: 1.5,
    paidJobs: 2,
    providerBlocked: false,
    providerBlockReason: null,
    remainingSessionUsd: 8.2,
    reservedPaidUsd: 0,
    sessionBudgetUsd: 10,
    totalJobs: 80,
    updatedAt: "2026-07-06T15:07:12.863Z",
  };
}
