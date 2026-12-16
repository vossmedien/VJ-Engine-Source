import { CloudUpload, Loader2, XCircle } from "lucide-react";
import type { Messages } from "../i18n";
import { TrackMultiSelect } from "./TrackMultiSelect";
import type { UploadOperations } from "./useUploadOperations";

type OperationsUploadPanelProps = {
  messages: Messages;
  operations: UploadOperations;
};

export function OperationsUploadPanel({
  messages,
  operations,
}: OperationsUploadPanelProps) {
  const {
    cancellingUploadFileId: cancellingFileId,
    cancelUploadFile: onCancelFile,
    createUpload: onCreateUpload,
    selectedTrackIds,
    setSelectedTrackIds: onSelectedTrackIdsChange,
    uploadPageUrl,
    uploadPending: pending,
    uploadQr,
    uploadSession,
  } = operations;
  return (
    <div className="operations-block">
      <h3>{messages.operations.createUpload}</h3>
      <button
        className={pending ? "ops-button pending" : "ops-button"}
        disabled={pending}
        type="button"
        onClick={onCreateUpload}
      >
        {pending ? (
          <Loader2 className="spin-icon" size={16} />
        ) : (
          <CloudUpload size={16} />
        )}
        <span>{messages.operations.createUpload}</span>
      </button>
      {uploadSession?.uploadPageUrl ? (
        <div className="upload-share">
          {uploadQr ? <img src={uploadQr} alt={messages.remote.qr} /> : null}
          <a
            href={uploadPageUrl || uploadSession.uploadPageUrl}
            target="_blank"
            rel="noreferrer"
          >
            {messages.operations.uploadLink}
          </a>
        </div>
      ) : null}
      {uploadSession ? (
        <TrackMultiSelect
          choices={uploadSession.trackChoices ?? []}
          disabled={pending}
          messages={messages}
          selectedIds={selectedTrackIds}
          onChange={onSelectedTrackIdsChange}
        />
      ) : null}
      {uploadSession?.files.length ? (
        <div className="operations-list compact upload-file-list">
          {uploadSession.files.map((file) => (
            <div className="operations-row" key={file.id}>
              <div>
                <strong>{file.name}</strong>
                <span>{messages.operations.status[file.status]}</span>
                <small>
                  {file.linkedTrackLabels?.length
                    ? file.linkedTrackLabels.join(" · ")
                    : messages.operations.noTrackAssignment}
                </small>
              </div>
              {isCancellableUploadStatus(file) ? (
                <button
                  aria-busy={cancellingFileId === file.id}
                  aria-label={`${cancelLabelFor(
                    file,
                    messages,
                    cancellingFileId,
                  )}: ${file.name}`}
                  className={
                    cancellingFileId === file.id
                      ? "operation-activity-cancel cancelling"
                      : "operation-activity-cancel"
                  }
                  disabled={cancellingFileId === file.id}
                  title={cancelLabelFor(file, messages, cancellingFileId)}
                  type="button"
                  onClick={() => onCancelFile(file)}
                >
                  {cancellingFileId === file.id ? (
                    <Loader2 className="spin-icon" size={16} />
                  ) : (
                    <XCircle size={16} />
                  )}
                  <span>
                    {cancelLabelFor(file, messages, cancellingFileId)}
                  </span>
                </button>
              ) : (
                <span className={`operation-activity-status ${file.status}`}>
                  {messages.operations.status[file.status]}
                </span>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function isCancellableUploadStatus(file: UploadFileStatus): boolean {
  return file.status === "uploading" || file.status === "processing";
}

function cancelLabelFor(
  file: UploadFileStatus,
  messages: Messages,
  cancellingFileId: string,
): string {
  return cancellingFileId === file.id
    ? messages.operations.cancelRunPending
    : messages.operations.cancelRun;
}
