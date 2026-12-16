import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { buildAutopilotReadiness } from "./autopilotReadiness";
import { RemoteAutopilotStartPanel } from "./RemoteAutopilotStartPanel";

describe("RemoteAutopilotStartPanel", () => {
  it("renders readiness and start action as one phone block", () => {
    const readiness = buildAutopilotReadiness({
      activeSourceCount: 2,
      budgetExceeded: false,
      costConfirmed: true,
      estimatedCostLabel: de.operations.autopilotNoAiCost,
      messages: de,
      needsCostConfirmation: false,
      plannedClipCount: 24,
      providersLoaded: true,
      running: false,
    });

    const markup = renderToStaticMarkup(
      <RemoteAutopilotStartPanel
        canStart
        cancelling={false}
        messages={de}
        providersLoaded
        readiness={readiness}
        running={false}
        onCancel={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    expect(markup).toContain("remote-autopilot-start ready");
    expect(markup).toContain(de.operations.autopilotReadinessTitle);
    expect(markup).toContain(de.operations.eventGenerate);
  });

  it("shows a cancellable running state", () => {
    const readiness = buildAutopilotReadiness({
      activeSourceCount: 2,
      budgetExceeded: false,
      costConfirmed: true,
      estimatedCostLabel: "$0.80",
      messages: de,
      needsCostConfirmation: false,
      plannedClipCount: 24,
      providersLoaded: true,
      running: true,
    });

    const markup = renderToStaticMarkup(
      <RemoteAutopilotStartPanel
        canStart={false}
        cancelling
        messages={de}
        providersLoaded
        readiness={readiness}
        running
        onCancel={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    expect(markup).toContain("remote-autopilot-start busy");
    expect(markup).toContain(de.operations.cancelRunPending);
    expect(markup).toContain('aria-busy="true"');
  });

  it("keeps paid cost confirmation next to the start action", () => {
    const readiness = buildAutopilotReadiness({
      activeSourceCount: 2,
      budgetExceeded: false,
      costConfirmed: false,
      estimatedCostLabel: "$4.80",
      messages: de,
      needsCostConfirmation: true,
      plannedClipCount: 24,
      providersLoaded: true,
      running: false,
    });

    const markup = renderToStaticMarkup(
      <RemoteAutopilotStartPanel
        canStart={false}
        cancelling={false}
        costConfirmation={{
          checked: false,
          label: "Kostenpflichtigen Google-Clip bis $4.80 bestätigen",
          onChange: vi.fn(),
        }}
        messages={de}
        providersLoaded
        readiness={readiness}
        running={false}
        onCancel={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    expect(markup).toContain("remote-autopilot-cost-confirm");
    expect(markup).toContain(
      "Kostenpflichtigen Google-Clip bis $4.80 bestätigen",
    );
  });
});
