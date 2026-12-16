import { ImagePlus, Loader2, Plus, Trash2 } from "lucide-react";
import { useRef } from "react";
import type { Messages } from "../i18n";
import { MAX_AUTOPILOT_THEMES } from "../lib/autopilotTheme";
import { referenceImageSrc } from "./remoteAiReferenceImages";

type RemoteAutopilotThemeListProps = {
  aiActive: boolean;
  messages: Messages;
  referenceImages: AiReferenceImageStatus[];
  themeReferenceIds: string[][];
  themes: string[];
  token: string;
  uploadingReferenceIndex: number | null;
  onAddTheme: () => void;
  onRemoveTheme: (index: number) => void;
  onUpdateTheme: (index: number, value: string) => void;
  onUploadReferenceFile: (
    file: File | null | undefined,
    themeIndex: number,
  ) => void;
};

export function RemoteAutopilotThemeList({
  aiActive,
  messages,
  referenceImages,
  themeReferenceIds,
  themes,
  token,
  uploadingReferenceIndex,
  onAddTheme,
  onRemoveTheme,
  onUpdateTheme,
  onUploadReferenceFile,
}: RemoteAutopilotThemeListProps) {
  const referenceFileInputRef = useRef<HTMLInputElement | null>(null);
  const referenceUploadIndexRef = useRef(0);

  const startReferenceUpload = (themeIndex: number) => {
    referenceUploadIndexRef.current = themeIndex;
    referenceFileInputRef.current?.click();
  };

  return (
    <div className="remote-autopilot-theme-list">
      <input
        ref={referenceFileInputRef}
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        hidden
        type="file"
        onChange={(event) =>
          onUploadReferenceFile(
            event.currentTarget.files?.[0],
            referenceUploadIndexRef.current,
          )
        }
      />
      <span>
        {aiActive
          ? messages.operations.autopilotThemes
          : messages.operations.autopilotSearchThemes}
      </span>
      {themes.map((theme, index) => (
        <div className="remote-autopilot-theme-item" key={index}>
          <label className="remote-autopilot-theme-row">
            <input
              placeholder={messages.operations.autopilotThemePlaceholder}
              type="text"
              value={theme}
              onChange={(event) =>
                onUpdateTheme(index, event.currentTarget.value)
              }
            />
            {aiActive ? (
              <button
                aria-busy={uploadingReferenceIndex === index}
                aria-label={messages.operations.aiUploadReferenceImage}
                className="remote-autopilot-image-button"
                disabled={uploadingReferenceIndex !== null}
                title={messages.operations.aiUploadReferenceImage}
                type="button"
                onClick={() => startReferenceUpload(index)}
              >
                {uploadingReferenceIndex === index ? (
                  <Loader2 className="spin-icon" size={14} />
                ) : (
                  <ImagePlus size={14} />
                )}
              </button>
            ) : null}
            <button
              aria-label={messages.operations.autopilotRemoveTheme}
              disabled={themes.length <= 1}
              title={messages.operations.autopilotRemoveTheme}
              type="button"
              onClick={() => onRemoveTheme(index)}
            >
              <Trash2 size={14} />
            </button>
          </label>
          {themeReferenceIds[index]?.length ? (
            <div className="remote-autopilot-theme-images">
              {themeReferenceIds[index]?.map((id) => {
                const image = referenceImages.find(
                  (candidate) => candidate.id === id,
                );

                return image ? (
                  <img alt="" key={id} src={referenceImageSrc(image, token)} />
                ) : null;
              })}
            </div>
          ) : null}
        </div>
      ))}
      <button
        className="remote-autopilot-add-theme"
        disabled={themes.length >= MAX_AUTOPILOT_THEMES}
        type="button"
        onClick={onAddTheme}
      >
        <Plus size={15} />
        <span>{messages.operations.autopilotAddTheme}</span>
      </button>
    </div>
  );
}
