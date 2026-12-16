import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { AiReferenceImages } from "./aiReferenceImages";

const temporaryRoots: string[] = [];

describe("AiReferenceImages", () => {
  afterEach(() => {
    for (const root of temporaryRoots.splice(0)) {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });

  it("reloads uploaded reference images from disk after restart", async () => {
    const root = temporaryRoot();
    const controller = new AiReferenceImages(root);
    const result = await controller.receive(
      new URL(
        "/api/ai-video/reference-images?filename=party%20friend.png",
        "http://127.0.0.1:5188",
      ),
      requestFromBuffer(Buffer.from("image-bytes")),
    );

    expect(result.ok).toBe(true);
    expect(controller.list()[0]).toMatchObject({
      mimeType: "image/png",
      name: "party friend.png",
    });

    const restored = new AiReferenceImages(root);
    const [image] = restored.list();

    expect(image).toMatchObject({
      mimeType: "image/png",
      name: "party friend.png",
      sizeBytes: Buffer.byteLength("image-bytes"),
    });
    expect(image?.id).toMatch(/^airef_[a-f0-9]{32}$/u);
    expect(restored.resolve([image?.id])).toHaveLength(1);
  });

  it("loads legacy reference image filenames", () => {
    const root = temporaryRoot();
    const id = "airef_1234567890abcdef1234567890abcdef";
    const directory = path.join(root, "inbox", "ai-reference-images");
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, `${id}.jpg`), "legacy");

    const controller = new AiReferenceImages(root);

    expect(controller.list()[0]).toMatchObject({
      id,
      mimeType: "image/jpeg",
      name: `${id}.jpg`,
      sizeBytes: Buffer.byteLength("legacy"),
    });
  });
});

function temporaryRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-ref-"));
  temporaryRoots.push(root);
  return root;
}

function requestFromBuffer(buffer: Buffer): http.IncomingMessage {
  return Readable.from([buffer]) as http.IncomingMessage;
}
