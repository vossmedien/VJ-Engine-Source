import {
  Bot,
  CheckCircle2,
  CloudUpload,
  Loader2,
  Search,
  XCircle,
} from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import type { Messages } from "../i18n";
import type { OperationsTabId } from "./operationTabs";

type RunwayStatus = keyof Messages["operations"]["status"];

type RunwayCard = {
  cancelling: boolean;
  id: OperationsTabId;
  icon: ReactNode;
  label: string;
  meta: string;
  onCancel?: () => void;
  status: RunwayStatus;
};

type OperationsRunwayProps = {
  activeTab: OperationsTabId;
  aiRunning: boolean;
  activeSourceCount: number;
  autopilotClipCount: number;
  discoveryRunning: boolean;
  eventRunning: boolean;
  latestAiJob: AiVideoJobStatus | null;
  latestEventRun: EventModeRunStatus | null;
  latestRun: CuratorRunStatus | null;
  messages: Messages;
  uploadSession: UploadSessionStatus | null;
  cancelling?: boolean;
  onCancelAi?: () => void;
  onCancelAutopilot?: () => void;
  onChange: (tab: OperationsTabId) => void;
};

export function OperationsRunway({
  activeTab,
  aiRunning,
  activeSourceCount,
  autopilotClipCount,
  discoveryRunning,
  eventRunning,
  latestAiJob,
  latestEventRun,
  latestRun,
  messages,
  uploadSession,
  cancelling = false,
  onCancelAi,
  onCancelAutopilot,
  onChange,
}: OperationsRunwayProps) {
  const autopilotRunning = discoveryRunning || eventRunning;
  const autopilotStatus = latestEventRun?.status ?? latestRun?.status;
  const cards: RunwayCard[] = [
    {
      cancelling,
      id: "autopilot" as const,
      icon: <Search size={16} />,
      label: messages.operations.tabAutopilot,
      meta: autopilotMeta(messages, activeSourceCount, autopilotClipCount),
      onCancel: autopilotRunning ? onCancelAutopilot : undefined,
      status: autopilotStatusFor(
        activeSourceCount,
        autopilotRunning,
        autopilotStatus,
      ),
    },
    {
      cancelling: false,
      id: "upload" as const,
      icon: <CloudUpload size={16} />,
      label: messages.operations.tabUpload,
      meta: uploadSession?.files.length
        ? formatRunwayMeta(messages.operations.runwayUploadMeta, {
            files: uploadSession.files.length,
          })
        : messages.operations.runwayUploadReady,
      status: "ready",
    },
    {
      cancelling,
      id: "ai" as const,
      icon: <Bot size={16} />,
      label: messages.operations.tabAi,
      meta: latestAiJob
        ? formatRunwayMeta(messages.operations.runwayAiMeta, {
            seconds: latestAiJob.seconds,
          })
        : messages.operations.runwayAiIdle,
      onCancel: aiRunning ? onCancelAi : undefined,
      status: activeStatus(aiRunning, latestAiJob?.status),
    },
  ];
  const tabRefs = useRef(new Map<OperationsTabId, HTMLButtonElement>());
  const moveFocus = (index: number) => {
    const card = cards[(index + cards.length) % cards.length];

    if (!card) return;
    onChange(card.id);
    tabRefs.current.get(card.id)?.focus();
  };
  const onTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      moveFocus(index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveFocus(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveFocus(0);
    } else if (event.key === "End") {
      event.preventDefault();
      moveFocus(cards.length - 1);
    }
  };

  return (
    <div className="operations-runway">
      <div
        aria-label={messages.operations.title}
        aria-orientation="horizontal"
        className="operations-runway-tabs"
        role="tablist"
      >
        {cards.map((card, index) => (
          <button
            aria-selected={activeTab === card.id}
            className={runwayCardClass(
              activeTab === card.id,
              card.status,
              Boolean(card.onCancel),
            )}
            key={card.id}
            ref={(element) => {
              if (element) tabRefs.current.set(card.id, element);
              else tabRefs.current.delete(card.id);
            }}
            role="tab"
            tabIndex={activeTab === card.id ? 0 : -1}
            type="button"
            onClick={() => onChange(card.id)}
            onKeyDown={(event) => onTabKeyDown(event, index)}
          >
            <span className="operations-runway-icon">
              {isBusyStatus(card.status) ? (
                <Loader2 className="spin-icon" size={16} />
              ) : card.status === "completed" ? (
                <CheckCircle2 size={16} />
              ) : (
                card.icon
              )}
            </span>
            <span className="operations-runway-main">
              <strong>{card.label}</strong>
              <em>{messages.operations.status[card.status]}</em>
            </span>
            <small>{card.meta}</small>
          </button>
        ))}
      </div>
      {cards.some((card) => card.onCancel) ? (
        <div className="operations-runway-actions">
          {cards.map((card) => (
            <div className="operations-runway-action-slot" key={card.id}>
              {card.onCancel ? (
                <button
                  aria-busy={card.cancelling}
                  aria-label={`${cancelLabel(messages, card)}: ${card.label}`}
                  className={runwayCancelClass(card.cancelling)}
                  disabled={card.cancelling}
                  title={cancelLabel(messages, card)}
                  type="button"
                  onClick={card.onCancel}
                >
                  {card.cancelling ? (
                    <Loader2 className="spin-icon" size={15} />
                  ) : (
                    <XCircle size={15} />
                  )}
                  <span>{cancelLabel(messages, card)}</span>
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function autopilotMeta(
  messages: Messages,
  activeSourceCount: number,
  autopilotClipCount: number,
): string {
  if (activeSourceCount <= 0) {
    return messages.operations.runwayAutopilotNeedsSource;
  }

  return formatRunwayMeta(
    activeSourceCount === 1
      ? messages.operations.runwayAutopilotMetaSingular
      : messages.operations.runwayAutopilotMeta,
    {
      clips: autopilotClipCount,
      sources: activeSourceCount,
    },
  );
}

function activeStatus(
  running: boolean,
  status: RunwayStatus | undefined,
): RunwayStatus {
  return running ? "running" : (status ?? "ready");
}

function autopilotStatusFor(
  activeSourceCount: number,
  running: boolean,
  status: RunwayStatus | undefined,
): RunwayStatus {
  if (!running && activeSourceCount <= 0) {
    return "needsAction";
  }

  return activeStatus(running, status);
}

function isBusyStatus(status: RunwayStatus): boolean {
  return ["processing", "running", "uploading"].includes(status);
}

function runwayCardClass(
  active: boolean,
  status: RunwayStatus,
  hasCancel: boolean,
): string {
  return `operations-runway-card ${active ? "active" : ""} ${status}${hasCancel ? " has-cancel" : ""}`;
}

function runwayCancelClass(cancelling: boolean): string {
  return cancelling
    ? "operations-runway-cancel cancelling"
    : "operations-runway-cancel";
}

function cancelLabel(messages: Messages, card: RunwayCard): string {
  return card.cancelling
    ? messages.operations.cancelRunPending
    : messages.operations.cancelRun;
}

function formatRunwayMeta(
  template: string,
  values: Record<string, number>,
): string {
  return Object.entries(values).reduce(
    (current, [key, value]) => current.replace(`{${key}}`, String(value)),
    template,
  );
}
