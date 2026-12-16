import type { Messages } from "../i18n";
import type { AiSongContext } from "../lib/aiSongContext";
import { OperationsAiPanel } from "./OperationsAiPanel";
import type { AiCameraId, AiLightingId, AiStyleId } from "./aiPromptSettings";

type OperationsAiTabSlotProps = {
  active: boolean;
  aiCamera: AiCameraId;
  aiLighting: AiLightingId;
  aiStyle: AiStyleId;
  cancelling: boolean;
  includeLiveContext: boolean;
  latestAiJob: AiVideoJobStatus | null;
  messages: Messages;
  mockPending: boolean;
  playNext: boolean;
  prompt: string;
  promptPreview: string;
  realPending: boolean;
  running: boolean;
  seconds: number;
  songContext: AiSongContext;
  onAiCameraChange: (value: AiCameraId) => void;
  onAiLightingChange: (value: AiLightingId) => void;
  onAiStyleChange: (value: AiStyleId) => void;
  onCancel: () => void;
  onIncludeLiveContextChange: (value: boolean) => void;
  onPlayNextChange: (value: boolean) => void;
  onPromptChange: (value: string) => void;
  onSecondsChange: (value: number) => void;
  onSongContextChange: (context: AiSongContext) => void;
  onStart: (mock: boolean) => void;
};

export function OperationsAiTabSlot({
  active,
  ...props
}: OperationsAiTabSlotProps) {
  return active ? <OperationsAiPanel {...props} /> : null;
}
