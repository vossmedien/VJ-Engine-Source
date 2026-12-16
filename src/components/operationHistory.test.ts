import { describe, expect, it } from "vitest";
import { boundedOperationHistory } from "./operationHistory";

describe("boundedOperationHistory", () => {
  it("keeps recent history within the limit", () => {
    const items = Array.from({ length: 8 }, (_, index) => ({
      id: `done-${index}`,
      status: "completed",
    }));

    expect(
      boundedOperationHistory(items, (item) => item.status === "running", 3),
    ).toEqual(items.slice(0, 3));
  });

  it("retains every active item even when active work exceeds the limit", () => {
    const items = [
      { id: "done-new", status: "completed" },
      { id: "active-old", status: "running" },
      { id: "done-old", status: "completed" },
      { id: "active-oldest", status: "running" },
    ];

    expect(
      boundedOperationHistory(items, (item) => item.status === "running", 1),
    ).toEqual([items[1], items[3]]);
  });
});
