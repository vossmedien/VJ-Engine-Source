import type { Locale, Messages } from "../i18n";
import { translateRuntimeText } from "../i18n";
import type { UseBeatClockResult } from "../hooks/useBeatClock";
import {
  type BeatClockRealtimeStore,
  useBeatClockRealtimeStore,
} from "../hooks/useBeatClockRealtimeStore";
import type { MediaClip, PlayerCommand, PlayerState } from "../lib/player";
import {
  type PlayerRealtimeStore,
  usePlayerRealtimeStore,
} from "../lib/playerRealtimeStore";
import type { RuntimeStatus } from "../lib/runtime";
import { BeatClockPanel } from "./BeatClockPanel";
import { BuildProvenanceDetails } from "./BuildProvenanceDetails";
import type { DisplayInfo, WorkspaceId } from "./ControlApp";
import { CuratorConnectionPanel } from "./CuratorConnectionPanel";
import { EventSetPanel } from "./EventSetPanel";
import { LibraryPanel } from "./LibraryPanel";
import { MusicSourcesPanel } from "./MusicSourcesPanel";
import type { OperationFeedback } from "./operationFeedbackLogic";
import { OperationsPanel } from "./OperationsPanel";
import { PartyModePanel } from "./PartyModePanel";
import { RemotePanel } from "./RemotePanel";
import { RuntimePathTable } from "./RuntimePathTable";
import { SchedulerPanel } from "./SchedulerPanel";
import { StatusPill } from "./StatusPill";

type Props = {
  activeWorkspace: WorkspaceId;
  buildProvenance: BuildProvenance | null;
  runtimeStatus: RuntimeStatus;
  playerState: PlayerState;
  libraryClips: MediaClip[];
  displays: DisplayInfo[];
  selectedDisplayId: number;
  realtimeStore: PlayerRealtimeStore;
  beatClock: UseBeatClockResult;
  beatClockRealtimeStore: BeatClockRealtimeStore;
  remoteStatus: RemoteStatus | null;
  locale: Locale;
  messages: Messages;
  onLocaleChange: (locale: Locale) => void;
  onSelectedDisplayChange: (displayId: number) => void;
  dispatchPlayerCommand: (command: PlayerCommand) => void;
  refreshLibrary: () => void;
  addFeedback: (feedback: Omit<OperationFeedback, "id">) => void;
  playLibraryClip: (clip: MediaClip) => void;
  queueLibraryClip: (clip: MediaClip) => void;
  queueLibraryClips: (clips: MediaClip[]) => void;
};

export function ControlSupportPanels(props: Props) {
  const { messages, playerState } = props;
  const targetDisplay =
    props.displays.find((display) => display.id === props.selectedDisplayId) ??
    props.displays[0];
  return (
    <>
      {props.activeWorkspace === "sets" ? (
        <EventSetPanel locale={props.locale} />
      ) : null}
      {props.activeWorkspace === "system" ? (
        <>
          <CuratorConnectionPanel locale={props.locale} />
          <section className="runtime-panel" aria-labelledby="runtime-heading">
            <div className="panel-heading">
              <div>
                <h2 id="runtime-heading">{messages.runtime.title}</h2>
                <p>{messages.runtime.subtitle}</p>
              </div>
              <StatusPill messages={messages} mode={props.runtimeStatus.mode} />
            </div>
            <RuntimePathTable
              messages={messages}
              status={props.runtimeStatus}
            />
            <BuildProvenanceDetails
              locale={props.locale}
              provenance={props.buildProvenance}
            />
            <label className="language-picker system-language-picker">
              <span>{messages.app.languageLabel}</span>
              <select
                id="language"
                name="language"
                value={props.locale}
                onChange={(event) => {
                  const locale = event.currentTarget.value;
                  if (locale === "de" || locale === "en")
                    props.onLocaleChange(locale);
                }}
              >
                <option value="de">{messages.language.de}</option>
                <option value="en">{messages.language.en}</option>
              </select>
            </label>
            <label className="display-picker">
              <span>{messages.runtime.outputDisplay}</span>
              <select
                id="output-display"
                name="output-display"
                value={targetDisplay?.id ?? 0}
                onChange={(event) =>
                  props.onSelectedDisplayChange(
                    Number(event.currentTarget.value),
                  )
                }
              >
                {props.displays.map((display) => (
                  <option key={display.id} value={display.id}>
                    {display.label} · {display.width}x{display.height}
                  </option>
                ))}
              </select>
            </label>
          </section>
        </>
      ) : null}
      {props.activeWorkspace === "music" ? (
        <>
          <MusicSourcesPanel messages={messages} />
          <LiveBeatClockPanel
            beatClockStore={props.beatClockRealtimeStore}
            messages={messages}
          />
        </>
      ) : null}
      {props.activeWorkspace === "system" ? (
        <RemotePanel
          locale={props.locale}
          messages={messages}
          remoteStatus={props.remoteStatus}
        />
      ) : null}
      {props.activeWorkspace === "library" ? (
        <LibraryPanel
          clips={props.libraryClips}
          locale={props.locale}
          messages={messages}
          playerState={playerState}
          refreshLibrary={props.refreshLibrary}
          onActionFeedback={props.addFeedback}
          onPlayClip={props.playLibraryClip}
          onQueueClip={props.queueLibraryClip}
          onQueueClips={props.queueLibraryClips}
        />
      ) : null}
      {props.activeWorkspace === "automation" ? (
        <OperationsPanel
          beatClockState={props.beatClock.state}
          libraryClips={props.libraryClips}
          maxClipLoops={playerState.visual.settings.maxClipLoops}
          messages={messages}
          playlistClips={playerState.playlist}
          refreshLibrary={props.refreshLibrary}
        />
      ) : null}
      {props.activeWorkspace === "status" ? (
        <PartyModePanel
          playerState={playerState}
          messages={messages}
          dispatchPlayerCommand={props.dispatchPlayerCommand}
        />
      ) : null}
      {props.activeWorkspace === "music" ? (
        <LiveSchedulerPanel
          beatClockStore={props.beatClockRealtimeStore}
          dispatchPlayerCommand={props.dispatchPlayerCommand}
          messages={messages}
          realtimeStore={props.realtimeStore}
        />
      ) : null}
      {props.activeWorkspace === "system" ? (
        <section className="log-panel" aria-labelledby="logs-heading">
          <div className="panel-heading">
            <div>
              <h2 id="logs-heading">{messages.logs.title}</h2>
              <p>{messages.logs.subtitle}</p>
            </div>
          </div>
          <ol className="event-log">
            {playerState.logs.map((event) => (
              <li className={`log-${event.level}`} key={event.id}>
                <span>{messages.logs.level[event.level]}</span>
                <p>{translateRuntimeText(event.message, messages)}</p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </>
  );
}

function LiveBeatClockPanel({
  beatClockStore,
  messages,
}: {
  beatClockStore: BeatClockRealtimeStore;
  messages: Messages;
}) {
  const beatClock = useBeatClockRealtimeStore(beatClockStore);
  return <BeatClockPanel beatClock={beatClock} messages={messages} />;
}

function LiveSchedulerPanel({
  beatClockStore,
  dispatchPlayerCommand,
  messages,
  realtimeStore,
}: {
  beatClockStore: BeatClockRealtimeStore;
  dispatchPlayerCommand: (command: PlayerCommand) => void;
  messages: Messages;
  realtimeStore: PlayerRealtimeStore;
}) {
  const beatClock = useBeatClockRealtimeStore(beatClockStore);
  const livePlayerState = usePlayerRealtimeStore(realtimeStore);

  return (
    <SchedulerPanel
      beatClockState={beatClock.state}
      dispatchPlayerCommand={dispatchPlayerCommand}
      messages={messages}
      playerState={livePlayerState}
    />
  );
}
