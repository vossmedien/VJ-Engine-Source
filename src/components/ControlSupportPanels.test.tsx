import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Messages } from "../i18n";
import type { UseBeatClockResult } from "../hooks/useBeatClock";
import { createBeatClockRealtimeStore } from "../hooks/useBeatClockRealtimeStore";
import { createInitialPlayerState } from "../lib/player";
import { createPlayerRealtimeStore } from "../lib/playerRealtimeStore";
import type { RuntimeStatus } from "../lib/runtime";
import { ControlSupportPanels } from "./ControlSupportPanels";
import type { WorkspaceId } from "./ControlApp";

vi.mock("./BeatClockPanel", () => ({
  BeatClockPanel: () => <section data-panel="beat" />,
}));
vi.mock("./CuratorConnectionPanel", () => ({
  CuratorConnectionPanel: () => <section data-panel="curator" />,
}));
vi.mock("./EventSetPanel", () => ({
  EventSetPanel: () => <section data-panel="event-set" />,
}));
vi.mock("./LibraryPanel", () => ({
  LibraryPanel: () => <section data-panel="library" />,
}));
vi.mock("./MusicSourcesPanel", () => ({
  MusicSourcesPanel: () => <section data-panel="music-source" />,
}));
vi.mock("./OperationsPanel", () => ({
  OperationsPanel: () => <section data-panel="operations" />,
}));
vi.mock("./PartyModePanel", () => ({
  PartyModePanel: () => <section data-panel="party" />,
}));
vi.mock("./RemotePanel", () => ({
  RemotePanel: () => <section data-panel="remote" />,
}));
vi.mock("./RuntimePathTable", () => ({ RuntimePathTable: () => null }));
vi.mock("./SchedulerPanel", () => ({
  SchedulerPanel: () => <section data-panel="scheduler" />,
}));

describe("ControlSupportPanels", () => {
  const cases: Array<[WorkspaceId, string[], string[]]> = [
    ["live", [], ["library", "operations", "event-set"]],
    ["library", ["library"], ["operations", "event-set"]],
    ["sets", ["event-set"], ["library", "operations"]],
    ["music", ["music-source", "beat", "scheduler"], ["library", "operations"]],
    ["automation", ["operations"], ["library", "event-set"]],
    ["status", ["party"], ["library", "operations"]],
    ["system", ["curator", "remote"], ["library", "operations", "event-set"]],
  ];

  it.each(cases)(
    "mounts only panels for the %s workspace",
    (activeWorkspace, visible, hidden) => {
      const markup = renderToStaticMarkup(
        <ControlSupportPanels {...props(activeWorkspace)} />,
      );
      for (const panel of visible) {
        expect(markup).toContain(`data-panel="${panel}"`);
      }
      for (const panel of hidden) {
        expect(markup).not.toContain(`data-panel="${panel}"`);
      }
    },
  );
});

function props(activeWorkspace: WorkspaceId) {
  const playerState = { ...createInitialPlayerState([]), logs: [] };
  const beatClock = { state: {} } as UseBeatClockResult;
  return {
    activeWorkspace,
    buildProvenance: null,
    runtimeStatus: {
      mode: "browser",
      paths: {
        root: "browser-preview",
        cache: "browser-preview",
        logs: "browser-preview",
        temp: "browser-preview",
      },
      versions: {
        chrome: "browser",
        electron: "not available",
        node: "not available",
      },
    } satisfies RuntimeStatus,
    playerState,
    libraryClips: [],
    displays: [
      {
        id: 1,
        label: "Main",
        width: 1920,
        height: 1080,
        x: 0,
        y: 0,
        primary: true,
      },
    ],
    selectedDisplayId: 1,
    beatClock,
    beatClockRealtimeStore: createBeatClockRealtimeStore(beatClock),
    remoteStatus: null,
    locale: "de" as const,
    messages: {
      app: { languageLabel: "Sprache" },
      language: { de: "Deutsch", en: "Englisch" },
      runtime: {
        title: "Runtime",
        subtitle: "Status",
        outputDisplay: "Display",
      },
      runtimeMode: {
        browser: "Browser",
        electron: "Electron",
        unavailable: "Nicht verfügbar",
      },
      logs: { title: "Logs", subtitle: "Status", level: {} },
    } as unknown as Messages,
    onLocaleChange: vi.fn(),
    onSelectedDisplayChange: vi.fn(),
    dispatchPlayerCommand: vi.fn(),
    refreshLibrary: vi.fn(),
    addFeedback: vi.fn(),
    playLibraryClip: vi.fn(),
    queueLibraryClip: vi.fn(),
    queueLibraryClips: vi.fn(),
    realtimeStore: createPlayerRealtimeStore(playerState),
  };
}
