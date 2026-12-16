import { describe, expect, it } from "vitest";
import { rememberRelatedProviderRuns } from "../scripts/network-smoke-joint.mjs";

describe("rememberRelatedProviderRuns", () => {
  it("retains a continuation chain after the initial run leaves the API window", () => {
    const history = new Map();
    const initial = run("initial", null, "completed", "2026-07-13T10:00:00Z");
    const first = run("first", "initial", "completed", "2026-07-13T10:01:00Z");

    rememberRelatedProviderRuns(history, [first, initial], "initial");

    const second = run("second", "first", "running", "2026-07-13T10:02:00Z");
    const remembered = rememberRelatedProviderRuns(
      history,
      [second, first],
      "initial",
    );

    expect(remembered.map((item) => item.id)).toEqual([
      "initial",
      "first",
      "second",
    ]);
    expect(remembered.at(-1)?.status).toBe("running");
  });

  it("updates the remembered status of a retained run", () => {
    const history = new Map();
    const active = run("initial", null, "running", "2026-07-13T10:00:00Z");

    rememberRelatedProviderRuns(history, [active], "initial");
    const remembered = rememberRelatedProviderRuns(
      history,
      [{ ...active, status: "completed" }],
      "initial",
    );

    expect(remembered[0]?.status).toBe("completed");
  });
});

function run(
  id: string,
  operationParentId: string | null,
  status: string,
  createdAt: string,
) {
  return { createdAt, id, operationParentId, status };
}
