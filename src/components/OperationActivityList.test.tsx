import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { OperationActivityList } from "./OperationActivityList";
import type { OperationActivityItem } from "./operationActivity";

describe("OperationActivityList", () => {
  it("shows cancel actions only for active operations", () => {
    const runningMarkup = renderToStaticMarkup(
      <OperationActivityList
        emptyLabel={de.operations.noActiveOperations}
        items={[fakeOperation({ status: "running" })]}
        messages={de}
        onCancel={vi.fn()}
      />,
    );
    const completedMarkup = renderToStaticMarkup(
      <OperationActivityList
        emptyLabel={de.operations.noRecentOperations}
        items={[fakeOperation({ status: "completed" })]}
        messages={de}
        onCancel={vi.fn()}
      />,
    );

    expect(runningMarkup).toContain(de.operations.cancelRun);
    expect(completedMarkup).not.toContain(de.operations.cancelRun);
    expect(completedMarkup).toContain(de.operations.status.completed);
  });

  it("labels an operation while cancellation is pending", () => {
    const markup = renderToStaticMarkup(
      <OperationActivityList
        cancellingId="operation-1"
        emptyLabel={de.operations.noActiveOperations}
        items={[fakeOperation({ id: "operation-1" })]}
        messages={de}
        onCancel={vi.fn()}
      />,
    );

    expect(markup).toContain(de.operations.cancelRunPending);
    expect(markup).toContain("operation-activity-cancel cancelling");
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain(
      `aria-label="${de.operations.cancelRunPending}: ${
        de.operations.tabDiscovery
      }"`,
    );
  });
});

function fakeOperation(
  overrides: Partial<OperationActivityItem> = {},
): OperationActivityItem {
  return {
    createdAt: "2026-07-04T10:00:00.000Z",
    detail: "YouTube",
    id: "operation-1",
    kind: "discovery",
    status: "running",
    title: de.operations.tabDiscovery,
    ...overrides,
  };
}
