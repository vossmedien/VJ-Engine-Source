import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { UploadController } from "./uploadController";

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

describe("desktop local media import", () => {
  it("rejects files outside the video allowlist before starting a worker", async () => {
    const root = temporaryRoot();
    const unsupportedFile = path.join(root, "not-a-video.txt");
    fs.writeFileSync(unsupportedFile, "private content");
    const runCancellable = () => {
      throw new Error("worker must not run for an unsupported file");
    };
    const controller = new UploadController({
      runtimeRoot: root,
      worker: { runCancellable } as never,
      onAssetReady: () => undefined,
    });

    const session = await controller.importLocalFiles([unsupportedFile]);

    expect(session.files).toHaveLength(1);
    expect(session.files[0]).toMatchObject({
      name: "not-a-video.txt",
      status: "error",
      error: "unsupported_media_type",
    });
  });
});

function temporaryRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-local-import-"));
  temporaryRoots.push(root);
  return root;
}
