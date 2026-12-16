import { Gauge, ShieldCheck, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import type { Messages } from "../i18n";
import type { PartyModeName, RuntimeHealthStatus } from "../lib/hardening";
import type { PlayerCommand, PlayerState } from "../lib/player";
import { friendlyIssueMessage } from "./hardeningIssueCopy";

type PartyModePanelProps = {
  playerState: PlayerState;
  messages: Messages;
  dispatchPlayerCommand: (command: PlayerCommand) => void;
};

const modeOrder: Array<{ mode: PartyModeName; icon: ReactNode }> = [
  { mode: "offline", icon: <WifiOff size={17} /> },
  { mode: "safe", icon: <ShieldCheck size={17} /> },
  { mode: "lowResource", icon: <Gauge size={17} /> },
];

export function PartyModePanel({
  playerState,
  messages,
  dispatchPlayerCommand,
}: PartyModePanelProps) {
  const { hardening } = playerState;
  const activeWatchdogs = hardening.watchdogs.filter(
    (watchdog) => watchdog.status !== "ok",
  );

  return (
    <section className="hardening-panel" aria-labelledby="hardening-heading">
      <div className="panel-heading">
        <div>
          <h2 id="hardening-heading">{messages.hardening.title}</h2>
          <p>{messages.hardening.subtitle}</p>
        </div>
        <StatusBadge status={hardening.health.overall} messages={messages} />
      </div>

      <div className="session-grid compact">
        <Metric
          label={messages.hardening.uptime}
          value={formatDuration(hardening.session.uptimeSeconds)}
        />
        <Metric
          label={messages.hardening.clips}
          value={String(hardening.session.clipsPlayed)}
        />
        <Metric
          label={messages.hardening.switches}
          value={String(hardening.session.schedulerSwitches)}
        />
      </div>

      <div className="issue-list">
        <span>{messages.hardening.issues}</span>
        {hardening.health.issues.length > 0 ? (
          hardening.health.issues.map((issue) => (
            <p className={`issue-${issue.level}`} key={issue.id}>
              {friendlyIssueMessage(issue, messages)}
            </p>
          ))
        ) : (
          <p>{messages.hardening.noIssues}</p>
        )}
      </div>

      <details className="hardening-details">
        <summary>{messages.hardening.protectionModes}</summary>
        <div className="party-mode-grid">
          {modeOrder.map(({ mode, icon }) => (
            <button
              className={
                hardening.modes[mode] ? "mode-toggle active" : "mode-toggle"
              }
              key={mode}
              type="button"
              onClick={() =>
                dispatchPlayerCommand({
                  type: "set-party-mode",
                  mode,
                  enabled: !hardening.modes[mode],
                })
              }
            >
              {icon}
              <span>{messages.hardening.modes[mode]}</span>
              <em>{messages.hardening.modeDescriptions[mode]}</em>
            </button>
          ))}
        </div>
      </details>

      {activeWatchdogs.length > 0 ? (
        <details className="hardening-details">
          <summary>{messages.hardening.technicalDetails}</summary>
          <div className="watchdog-list">
            {activeWatchdogs.map((watchdog) => (
              <div className="watchdog-row" key={watchdog.id}>
                <span>{watchdog.label}</span>
                <strong className={`health-text-${watchdog.status}`}>
                  {messages.hardening.status[watchdog.status]}
                </strong>
                <em>{watchdog.message}</em>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}

function StatusBadge({
  status,
  messages,
}: {
  status: RuntimeHealthStatus;
  messages: Messages;
}) {
  return (
    <span className={`hardening-badge hardening-${status}`}>
      {messages.hardening.status[status]}
    </span>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <span>
      <em>{label}</em>
      <strong>{value}</strong>
    </span>
  );
}

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;

  if (hours > 0) {
    return `${hours}h ${remainingMinutes}m`;
  }

  return `${remainingMinutes}m ${seconds}s`;
}
