import { describe, expect, it, vi } from "vitest";
import {
  clickRemoteButton,
  createIphoneSafariSession,
  redactWebdriverMessage,
  remoteSurfaceSnapshot,
  setRemoteFileInput,
  webdriverRequest,
} from "./iphone-webdriver-client.mjs";

describe("iphone webdriver client", () => {
  it("creates an iOS Safari session without leaking unrelated capabilities", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ value: { sessionId: "iphone-session" } }),
    );

    const response = await createIphoneSafariSession(
      "http://127.0.0.1:55559",
      "Servusla",
      { fetchImpl },
    );

    expect(response).toMatchObject({
      ok: true,
      value: { sessionId: "iphone-session" },
    });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      capabilities: {
        alwaysMatch: {
          browserName: "Safari",
          platformName: "iOS",
          "safari:deviceName": "Servusla",
        },
      },
    });
  });

  it("preserves a structured session blocker", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        {
          value: {
            error: "session not created",
            message: "device is locked",
          },
        },
        500,
      ),
    );

    await expect(
      webdriverRequest("http://127.0.0.1:55559", "/session", {
        fetchImpl,
        method: "POST",
      }),
    ).resolves.toMatchObject({
      httpStatus: 500,
      ok: false,
      value: {
        error: "session not created",
        message: "device is locked",
      },
    });
  });

  it("turns an unusable physical device response into an actionable blocker", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        {
          value: {
            error: "session not created",
            message:
              "Could not create a session: Some devices were found, but could not be used:",
          },
        },
        500,
      ),
    );

    const response = await webdriverRequest(
      "http://127.0.0.1:55559",
      "/session",
      { fetchImpl, method: "POST" },
    );

    expect(response.value.message).toContain(
      "Safari Remote Automation or device trust is unavailable.",
    );
  });

  it("redacts physical Apple device identifiers from diagnostics", () => {
    expect(
      redactWebdriverMessage(
        "Servusla (A1B2C3D4-0011223344556677): device is locked",
      ),
    ).toBe("Servusla ([device-id-redacted]): device is locked");
    expect(
      redactWebdriverMessage(
        "device 839E273D-7C25-5B8C-983D-CBA20BA3E3F5 is unavailable",
      ),
    ).toBe("device [device-id-redacted] is unavailable");
    expect(
      redactWebdriverMessage(
        "/Users/test/Projects/VJ Engine exited unexpectedly",
      ),
    ).toBe("[home]/Projects/VJ Engine exited unexpectedly");
  });

  it("uses bounded DOM scripts for surface reads and button clicks", async () => {
    const payloads = [];
    const fetchImpl = vi.fn(async (_url, request) => {
      payloads.push(JSON.parse(request.body));
      return jsonResponse({
        value:
          payloads.length === 1
            ? { activeTopTab: "Live", topTabs: ["Live", "Medien"] }
            : { clicked: true, matchCount: 1 },
      });
    });

    await expect(
      remoteSurfaceSnapshot("http://127.0.0.1:55559", "session", {
        fetchImpl,
      }),
    ).resolves.toMatchObject({ activeTopTab: "Live" });
    await expect(
      clickRemoteButton(
        "http://127.0.0.1:55559",
        "session",
        ".remote-tab",
        "Medien",
        { fetchImpl },
      ),
    ).resolves.toEqual({ clicked: true, matchCount: 1 });
    expect(payloads[1].args).toEqual([".remote-tab", "Medien"]);
    expect(payloads[0].script).toContain("hasReferenceUpload");
    expect(payloads[0].script).toContain("hasOperationsStatus");
    expect(payloads[0].script).toContain('[aria-pressed="true"]');
    expect(payloads[0].script).toContain('[aria-selected="true"]');
  });

  it("dispatches bounded in-browser file inputs for physical upload flows", async () => {
    const fetchImpl = vi.fn(async (_url, request) => {
      const payload = JSON.parse(request.body);
      expect(payload.args).toEqual([
        ".remote-ai-reference-images input[type=file]",
        "consent.png",
        "image/png",
        "cG5n",
      ]);
      expect(payload.script).toContain("new DataTransfer()");
      expect(payload.script).toContain("item: (index)");
      return jsonResponse({ value: { dispatched: true, sizeBytes: 3 } });
    });

    await expect(
      setRemoteFileInput(
        "http://127.0.0.1:55559",
        "session",
        ".remote-ai-reference-images input[type=file]",
        {
          base64: "cG5n",
          mimeType: "image/png",
          name: "consent.png",
        },
        { fetchImpl },
      ),
    ).resolves.toEqual({ dispatched: true, sizeBytes: 3 });
  });
});

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { "content-type": "application/json" },
    status,
  });
}
