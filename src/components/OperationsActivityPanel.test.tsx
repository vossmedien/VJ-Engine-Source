import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { OperationsActivityPanel } from "./OperationsActivityPanel";
import type { OperationActivityItem } from "./operationActivity";

describe("OperationsActivityPanel", () => {
  it("keeps recent operations visible when nothing is running", () => {
    const markup = renderToStaticMarkup(
      <OperationsActivityPanel
        cancellingAll={false}
        cancellingId=""
        items={[]}
        messages={de}
        recentItems={[
          fakeOperation({
            id: "done-1",
            status: "completed",
            title: "KI Clip",
          }),
        ]}
        onCancel={vi.fn()}
        onCancelAll={vi.fn()}
      />,
    );

    expect(markup).toContain(de.operations.recentOperations);
    expect(markup).toContain("KI Clip");
    expect(markup).toContain(de.operations.status.completed);
    expect(markup).not.toContain(de.operations.cancelAllRuns);
  });

  it("shows cancel controls for active operations", () => {
    const markup = renderToStaticMarkup(
      <OperationsActivityPanel
        cancellingAll={false}
        cancellingId=""
        items={[
          fakeOperation({
            id: "run-1",
            kind: "discovery",
            title: de.operations.tabDiscovery,
          }),
        ]}
        messages={de}
        onCancel={vi.fn()}
        onCancelAll={vi.fn()}
      />,
    );

    expect(markup).toContain(de.operations.cancelAllRuns);
    expect(markup).toContain(
      `aria-label="Abbrechen: ${de.operations.tabDiscovery}"`,
    );
  });

  it("shows when all active operations are being cancelled", () => {
    const markup = renderToStaticMarkup(
      <OperationsActivityPanel
        cancellingAll
        cancellingId=""
        items={[fakeOperation({ id: "run-1" })]}
        messages={de}
        onCancel={vi.fn()}
        onCancelAll={vi.fn()}
      />,
    );

    expect(markup).toContain(de.operations.cancelAllRunsPending);
    expect(markup).toContain('aria-busy="true"');
  });
});

function fakeOperation(
  overrides: Partial<OperationActivityItem> = {},
): OperationActivityItem {
  return {
    createdAt: "2026-07-04T10:00:00.000Z",
    detail: "8s · kostenfrei",
    id: "operation-1",
    kind: "ai",
    status: "running",
    title: de.operations.tabAi,
    ...overrides,
  };
}
