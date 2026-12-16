import { afterEach, describe, expect, it, vi } from "vitest";
import {
  sanitizeWorkerFailureDetail,
  workerFailureMessage,
} from "./workerFailure";

describe("workerFailureMessage", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reports an otherwise silent non-zero exit code", () => {
    expect(
      workerFailureMessage({ code: 1, signal: null, stderr: "", stdout: "" }),
    ).toBe("Worker command exited with code 1.");
  });

  it("preserves a process termination signal", () => {
    expect(
      workerFailureMessage({
        code: null,
        signal: "SIGKILL",
        stderr: "",
        stdout: "",
      }),
    ).toBe("Worker command exited with signal SIGKILL.");
  });

  it("redacts configured credentials and common secret fields", () => {
    vi.stubEnv("PEXELS_API_KEY", "pexels-live-secret");

    const detail = sanitizeWorkerFailureDetail(
      "Authorization: Bearer bearer-secret " +
        "https://example.test/video?key=query-secret&token=url-token " +
        'api_key="field-secret" pexels-live-secret',
    );

    expect(detail).toContain("Authorization: Bearer [secret]");
    expect(detail).toContain("key=[secret]");
    expect(detail).toContain("token=[secret]");
    expect(detail).toContain('api_key="[secret]');
    expect(detail).not.toContain("bearer-secret");
    expect(detail).not.toContain("field-secret");
    expect(detail).not.toContain("pexels-live-secret");
  });
});
