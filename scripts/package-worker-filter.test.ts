import { describe, expect, it } from "vitest";
import { includePackagedWorkerPath } from "./macos-signing.mjs";

describe("packaged Python worker", () => {
  it("excludes mutable bytecode from the signed bundle", () => {
    expect(includePackagedWorkerPath("worker/vj_engine/runtime.py")).toBe(true);
    expect(includePackagedWorkerPath("worker/vj_engine/runtime.pyc")).toBe(
      false,
    );
    expect(
      includePackagedWorkerPath(
        "worker/vj_engine/__pycache__/runtime.cpython-314.pyc",
      ),
    ).toBe(false);
    expect(includePackagedWorkerPath("worker/tests/test_runtime.py")).toBe(
      false,
    );
    expect(includePackagedWorkerPath("worker/vj_engine/test_runtime.py")).toBe(
      false,
    );
  });
});
