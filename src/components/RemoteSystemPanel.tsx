import { Gauge, ShieldCheck, WifiOff } from "lucide-react";
import type { Locale, Messages } from "../i18n";
import type { PlayerState } from "../lib/player";
import { hardeningIssueCopy } from "./hardeningIssueCopy";
import { BuildProvenanceDetails } from "./BuildProvenanceDetails";
import { RemoteButton, RemoteStat } from "./RemoteControls";
import { RemoteOperationsStatus } from "./RemoteOperationsStatus";
import { RemoteWorkerIssueDetails } from "./RemoteWorkerIssueDetails";

type RemoteSystemPanelProps = {
  buildProvenance?: BuildProvenance | null;
  displays: DisplayInfo[];
  locale: Locale;
  messages: Messages;
  outputDisplayId: number | null;
  playerState: PlayerState;
  token: string;
  isCommandPending: (command: Record<string, unknown>) => boolean;
  onCommand: (command: Record<string, unknown>) => void | Promise<unknown>;
  onLocaleChange: (locale: Locale) => void;
  onOutputDisplayChange: (displayId: number) => void;
};

export function RemoteSystemPanel({
  buildProvenance,
  displays,
  isCommandPending,
  locale,
  messages,
  onCommand,
  onLocaleChange,
  onOutputDisplayChange,
  outputDisplayId,
  playerState,
  token,
}: RemoteSystemPanelProps) {
  const enabledProviders = playerState.controls.providers.filter(
    (provider) => provider.enabled,
  ).length;
  const providerCount = playerState.controls.providers.length;
  const outputStatus = playerState.outputOpen
    ? messages.remote.outputOpen
    : messages.remote.outputClosed;
  const hardeningIssues = playerState.hardening.health.issues
    .map((issue) => hardeningIssueCopy(issue, messages))
    .slice(0, 3);

  return (
    <div className="remote-system-stack">
      <section className="remote-card remote-system-card">
        <div className="remote-card-heading">
          <h2>{messages.hardening.title}</h2>
          <span className="remote-system-pill">
            {messages.hardening.status[playerState.hardening.health.overall]}
          </span>
        </div>
        <div className="remote-list">
          <RemoteStat
            label={messages.hardening.health}
            value={
              messages.hardening.status[playerState.hardening.health.overall]
            }
          />
          <RemoteStat
            label={messages.hardening.warmup}
            value={
              messages.hardening.status[playerState.hardening.warmup.status]
            }
          />
          <RemoteStat
            label={messages.hardening.clients}
            value={String(playerState.hardening.session.remoteClients)}
          />
        </div>
        <div className="remote-system-action-list">
          <span>{messages.hardening.nextAction}</span>
          {hardeningIssues.length ? (
            hardeningIssues.map((issue) => (
              <article
                className={`remote-system-action-item ${issue.level}`}
                key={issue.id}
              >
                <p>{issue.message}</p>
                {issue.id === "worker-error-jobs" ? (
                  <RemoteWorkerIssueDetails messages={messages} token={token} />
                ) : null}
              </article>
            ))
          ) : (
            <p className="remote-system-action-ok">
              {messages.hardening.noActionNeeded}
            </p>
          )}
        </div>
        <div className="remote-action-grid remote-system-mode-actions">
          <RemoteButton
            icon={<WifiOff size={18} />}
            label={messages.hardening.modes.offline}
            pending={isCommandPending({
              command: "set-party-mode",
              mode: "offline",
            })}
            primary={playerState.hardening.modes.offline}
            onClick={() =>
              onCommand({
                command: "set-party-mode",
                mode: "offline",
                enabled: !playerState.hardening.modes.offline,
              })
            }
          />
          <RemoteButton
            icon={<ShieldCheck size={18} />}
            label={messages.hardening.modes.safe}
            pending={isCommandPending({
              command: "set-party-mode",
              mode: "safe",
            })}
            primary={playerState.hardening.modes.safe}
            onClick={() =>
              onCommand({
                command: "set-party-mode",
                mode: "safe",
                enabled: !playerState.hardening.modes.safe,
              })
            }
          />
          <RemoteButton
            icon={<Gauge size={18} />}
            label={messages.hardening.modes.lowResource}
            pending={isCommandPending({
              command: "set-party-mode",
              mode: "lowResource",
            })}
            primary={playerState.hardening.modes.lowResource}
            onClick={() =>
              onCommand({
                command: "set-party-mode",
                mode: "lowResource",
                enabled: !playerState.hardening.modes.lowResource,
              })
            }
          />
        </div>
      </section>

      <RemoteOperationsStatus
        messages={messages}
        showRecent={false}
        token={token}
      />

      <section className="remote-card remote-system-card">
        <div className="remote-card-heading">
          <h2>{messages.remote.output}</h2>
          <span className={statusClass(playerState.outputOpen)}>
            {outputStatus}
          </span>
        </div>
        {displays.length ? (
          <label className="remote-system-display">
            <span>{messages.runtime.outputDisplay}</span>
            <select
              value={outputDisplayId ?? displays[0].id}
              onChange={(event) =>
                onOutputDisplayChange(Number(event.currentTarget.value))
              }
            >
              {displays.map((display) => (
                <option key={display.id} value={display.id}>
                  {display.label} · {display.width}x{display.height}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </section>

      <section className="remote-card remote-system-card">
        <div className="remote-card-heading">
          <h2>{messages.remote.providers}</h2>
          <span className="remote-system-pill">
            {enabledProviders}/{providerCount}
          </span>
        </div>
        <div className="remote-system-provider-list">
          {playerState.controls.providers.map((provider) => (
            <label className="remote-system-provider-row" key={provider.id}>
              <span>
                <strong>{provider.name}</strong>
                <em>
                  {provider.enabled
                    ? messages.remote.enabled
                    : messages.remote.disabled}
                </em>
              </span>
              <input
                checked={provider.enabled}
                disabled={isCommandPending({
                  command: "set-provider-enabled",
                  providerId: provider.id,
                })}
                type="checkbox"
                onChange={(event) =>
                  void onCommand({
                    command: "set-provider-enabled",
                    providerId: provider.id,
                    enabled: event.currentTarget.checked,
                  })
                }
              />
            </label>
          ))}
        </div>
      </section>

      <section className="remote-card remote-system-card">
        <div className="remote-card-heading">
          <h2>{messages.app.languageLabel}</h2>
        </div>
        <label className="remote-system-language">
          <span>{messages.app.languageLabel}</span>
          <select
            value={locale}
            onChange={(event) => {
              const nextLocale = event.currentTarget.value;

              if (nextLocale === "de" || nextLocale === "en") {
                onLocaleChange(nextLocale);
              }
            }}
          >
            <option value="de">{messages.language.de}</option>
            <option value="en">{messages.language.en}</option>
          </select>
        </label>
      </section>

      <section className="remote-card remote-system-card">
        <BuildProvenanceDetails
          compact
          locale={locale}
          provenance={buildProvenance}
        />
      </section>
    </div>
  );
}

function statusClass(open: boolean): string {
  return open
    ? "remote-system-pill remote-system-pill-ok"
    : "remote-system-pill remote-system-pill-warn";
}
