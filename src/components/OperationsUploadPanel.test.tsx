import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { OperationsUploadPanel } from "./OperationsUploadPanel";
import type { UploadOperations } from "./useUploadOperations";

describe("OperationsUploadPanel", () => {
  it("allows cancelling files while they are still uploading", () => {
    const markup = renderPanel({
      uploadSession: fakeUploadSession([
        fakeUploadFile({ id: "file-uploading", status: "uploading" }),
      ]),
    });

    expect(markup).toContain(de.operations.cancelRun);
    expect(markup).toContain(
      `aria-label="${de.operations.cancelRun}: phone.mov"`,
    );
  });

  it("shows a readable cancellation state for active uploads", () => {
    const markup = renderPanel({
      cancellingUploadFileId: "file-processing",
      uploadSession: fakeUploadSession([
        fakeUploadFile({ id: "file-processing", status: "processing" }),
      ]),
    });

    expect(markup).toContain(de.operations.cancelRunPending);
    expect(markup).toContain("operation-activity-cancel cancelling");
    expect(markup).toContain('aria-busy="true"');
  });
});

function renderPanel(overrides: Partial<UploadOperations> = {}): string {
  return renderToStaticMarkup(
    <OperationsUploadPanel
      messages={de}
      operations={
        {
          cancellingUploadFileId: "",
          cancelUploadFile: vi.fn(),
          createUpload: vi.fn(),
          selectedTrackIds: [],
          setSelectedTrackIds: vi.fn(),
          uploadPageUrl: "",
          uploadPending: false,
          uploadQr: "",
          uploadSession: null,
          ...overrides,
        } as UploadOperations
      }
    />,
  );
}

function fakeUploadSession(files: UploadFileStatus[]): UploadSessionStatus {
  return {
    id: "upload-session",
    uploadPageUrl: "http://127.0.0.1/upload",
    uploadToken: "upload-token",
    expiresAt: "2026-07-04T11:00:00.000Z",
    files,
  };
}

function fakeUploadFile(
  overrides: Partial<UploadFileStatus> = {},
): UploadFileStatus {
  return {
    createdAt: "2026-07-04T10:00:00.000Z",
    id: "file-1",
    name: "phone.mov",
    playNext: false,
    sizeBytes: 1024,
    status: "processing",
    ...overrides,
  };
}
