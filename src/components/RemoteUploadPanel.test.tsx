import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { RemoteUploadFileRow, RemoteUploadPanel } from "./RemoteUploadPanel";
import { uploadReadyFilesToNotify } from "./remoteUploadReadiness";
import { storeUploadSession } from "./remoteUploadSessionStore";

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

describe("RemoteUploadFileRow", () => {
  beforeEach(() => {
    reactActEnvironment().IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    if (mountedRoot && mountedContainer) {
      act(() => mountedRoot?.unmount());
      mountedContainer.remove();
    }

    mountedRoot = null;
    mountedContainer = null;
    localStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders direct video upload in the remote upload tab", () => {
    const markup = renderToStaticMarkup(
      <RemoteUploadPanel messages={de} token="remote-token" />,
    );

    expect(markup).toContain(de.operations.uploadVideo);
    expect(markup).toContain('type="file"');
    expect(markup).toContain("video/mp4");
    expect(markup).toContain(de.operations.openUpload);
  });

  it("shows a readable pending cancellation state", () => {
    const markup = renderToStaticMarkup(
      <RemoteUploadFileRow
        cancelling
        file={fakeUploadFile()}
        messages={de}
        onCancel={vi.fn()}
      />,
    );

    expect(markup).toContain(de.operations.cancelRunPending);
    expect(markup).toContain('class="cancelling"');
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain(
      `aria-label="${de.operations.cancelRunPending}: phone.mov"`,
    );
  });

  it("does not notify already-ready files restored from storage", async () => {
    storeUploadSession(
      fakeUploadSession([
        fakeUploadFile({
          id: "file-ready",
          status: "ready",
        }),
      ]),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          ok: true,
          session: fakeUploadSession([
            fakeUploadFile({
              id: "file-ready",
              status: "ready",
            }),
          ]),
        }),
      ),
    );
    const onUploadReady = vi.fn();

    mountedContainer = document.createElement("div");
    document.body.append(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    await act(async () => {
      mountedRoot?.render(
        <RemoteUploadPanel
          messages={de}
          token="remote-token"
          onUploadReady={onUploadReady}
        />,
      );
      await Promise.resolve();
    });

    expect(onUploadReady).not.toHaveBeenCalled();
  });

  it("collects each newly-ready upload once", () => {
    const observedIds = new Set(["file-a"]);
    const session = fakeUploadSession([
      fakeUploadFile({ id: "file-a", status: "ready" }),
      fakeUploadFile({ id: "file-b", name: "ready.mov", status: "ready" }),
      fakeUploadFile({ id: "file-c", status: "processing" }),
    ]);

    expect(uploadReadyFilesToNotify(session, observedIds)).toEqual([
      session.files[1],
    ]);
    expect(uploadReadyFilesToNotify(session, observedIds)).toEqual([]);
    expect([...observedIds].sort()).toEqual(["file-a", "file-b"]);
  });
});

function fakeUploadSession(files: UploadFileStatus[]): UploadSessionStatus {
  return {
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    files,
    id: "upload-session",
    uploadPageUrl: "http://127.0.0.1:5188/upload/upload-session",
    uploadToken: "upload-token",
  };
}

function fakeUploadFile(
  overrides: Partial<UploadFileStatus> = {},
): UploadFileStatus {
  return {
    createdAt: "2026-07-04T10:00:00.000Z",
    id: "file-1",
    name: "phone.mov",
    playNext: true,
    sizeBytes: 1024,
    status: "processing",
    ...overrides,
  };
}

function jsonResponse(payload: unknown): Response {
  return {
    json: () => Promise.resolve(payload),
  } as Response;
}

function reactActEnvironment(): { IS_REACT_ACT_ENVIRONMENT?: boolean } {
  return globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
}
