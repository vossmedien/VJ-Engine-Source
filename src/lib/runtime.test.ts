import { describe, expect, it } from "vitest";
import { hasRuntimePathShape } from "./runtime";

describe("hasRuntimePathShape", () => {
  it("accepts the expected runtime path contract", () => {
    expect(
      hasRuntimePathShape({
        root: "/tmp/vj",
        cache: "/tmp/vj/cache",
        logs: "/tmp/vj/logs",
        temp: "/tmp/vj/temp",
      }),
    ).toBe(true);
  });

  it("rejects missing or non-string path values", () => {
    expect(hasRuntimePathShape(null)).toBe(false);
    expect(hasRuntimePathShape({ root: "/tmp/vj" })).toBe(false);
    expect(
      hasRuntimePathShape({
        root: "/tmp/vj",
        cache: 1,
        logs: "/tmp/vj/logs",
        temp: "/tmp/vj/temp",
      }),
    ).toBe(false);
  });
});
