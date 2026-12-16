import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiVideoJobStatus } from "./aiVideoJobs";
import { renderGoogleVideo } from "./googleAiVideo";

describe("renderGoogleVideo", () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  afterEach(() => {
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }

    vi.restoreAllMocks();
  });

  it("adds request context without retrying a paid generation request", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new TypeError("fetch failed"));
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-google-"));

    try {
      await expect(
        renderGoogleVideo(runtimeRoot, fakeJob(), new AbortController().signal),
      ).rejects.toThrow("Google AI generation request connection failed.");

      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("sends reference images as image input parts", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    const requestBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      requestBodies.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(JSON.stringify({ error: { message: "stop" } }), {
        status: 400,
      });
    });
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-google-"));
    const referencePath = path.join(runtimeRoot, "reference.png");

    fs.writeFileSync(referencePath, Buffer.from("image-data"));

    try {
      await expect(
        renderGoogleVideo(
          runtimeRoot,
          fakeJob(),
          new AbortController().signal,
          [
            fakeReference("one", referencePath),
            fakeReference("two", referencePath),
          ],
        ),
      ).rejects.toThrow("Google AI video request failed with 400");

      const requestBody = requestBodies[0] as {
        background?: unknown;
        generation_config?: unknown;
        input?: unknown;
        response_format?: unknown;
        store?: unknown;
        stream?: unknown;
      };
      expect(requestBody).toMatchObject({
        background: false,
        store: true,
        stream: false,
      });
      expect(requestBody.generation_config).toMatchObject({
        video_config: { task: "reference_to_video" },
      });
      expect(requestBody.response_format).toMatchObject({
        type: "video",
        aspect_ratio: "16:9",
        duration: "8s",
      });
      expect(requestBody.input).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "text",
            text: expect.stringContaining("128 BPM"),
          }),
          expect.objectContaining({ type: "image", mime_type: "image/png" }),
        ]),
      );
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });

  it("deletes stored URI video and interaction after download", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    const requests: Array<{ method: string; url: string }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      requests.push({ method, url });

      if (method === "POST" && url.includes("/interactions?")) {
        return Response.json({
          id: "interactions/interaction-test",
          output_video: {
            type: "video",
            uri: "https://generativelanguage.googleapis.com/v1beta/files/file-test",
          },
        });
      }

      if (method === "GET" && url.includes("/files/file-test?")) {
        return Response.json({ state: "ACTIVE" });
      }

      if (method === "GET" && url.includes("file-test:download")) {
        return new Response(Buffer.from("mp4-data"), { status: 200 });
      }

      if (method === "DELETE") {
        return new Response(null, { status: 204 });
      }

      return Response.json(
        { error: { message: "unexpected request" } },
        {
          status: 500,
        },
      );
    });
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-google-"));

    try {
      const outputPath = await renderGoogleVideo(
        runtimeRoot,
        fakeJob(),
        new AbortController().signal,
      );

      expect(fs.readFileSync(outputPath, "utf8")).toBe("mp4-data");
      expect(requests).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            method: "DELETE",
            url: expect.stringContaining("/files/file-test?"),
          }),
          expect.objectContaining({
            method: "DELETE",
            url: expect.stringContaining("/interactions/interaction-test?"),
          }),
        ]),
      );
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });
});

function fakeJob(): AiVideoJobStatus {
  return {
    aspectRatio: "16:9",
    createdAt: "2026-07-04T19:20:00.000Z",
    estimatedCostUsd: 0.8,
    id: "aivideo_test",
    mock: false,
    model: "gemini-omni-flash-preview",
    playNext: true,
    prompt: "club crowd, moving camera, no still images",
    providerId: "ai-google",
    seconds: 8,
    source: "manual",
    status: "queued",
    trackContext: {
      bpm: 128,
      title: "Test track",
    },
  };
}

function fakeReference(id: string, filePath: string) {
  return {
    id,
    name: `${id}.png`,
    mimeType: "image/png" as const,
    sizeBytes: 10,
    src: `/api/ai-video/reference-images/${id}/file`,
    createdAt: "2026-07-04T19:20:00.000Z",
    filePath,
  };
}
