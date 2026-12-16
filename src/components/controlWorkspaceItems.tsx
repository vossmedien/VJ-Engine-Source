import {
  Library,
  ListMusic,
  MonitorUp,
  Music,
  Settings,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { Messages } from "../i18n";
import type { PlayerState } from "../lib/player";
import type { WorkspaceNavItem } from "./ControlWorkspaceNav";
import type { WorkspaceId } from "./ControlApp";

type BeatClockLike = { state: { bpm: number | null } };

type WorkspaceNavInput = {
  beatClock: BeatClockLike;
  eventSetConnected: boolean;
  libraryClipCount: number;
  messages: Messages;
  playerState: PlayerState;
  setText: {
    connected: string;
    disconnected: string;
    nav: string;
    description: string;
  };
};

export function buildWorkspaceNavItems({
  beatClock,
  eventSetConnected,
  libraryClipCount,
  messages,
  playerState,
  setText,
}: WorkspaceNavInput): WorkspaceNavItem<WorkspaceId>[] {
  const workspaceText = messages.workspaces.items;

  return [
    {
      id: "live",
      label: workspaceText.live.label,
      description: workspaceText.live.description,
      meta: playerState.outputOpen
        ? messages.remote.outputOpen
        : messages.remote.outputClosed,
      metaTone: playerState.outputOpen ? "ok" : "warn",
      icon: <MonitorUp size={18} />,
    },
    {
      id: "library",
      label: workspaceText.library.label,
      description: workspaceText.library.description,
      meta: `${libraryClipCount} ${messages.queue.readyAssets}`,
      metaTone: "neutral",
      icon: <Library size={18} />,
    },
    {
      id: "sets",
      label: setText.nav,
      description: setText.description,
      meta: eventSetConnected ? setText.connected : setText.disconnected,
      metaTone: eventSetConnected ? "ok" : "warn",
      icon: <ListMusic size={18} />,
    },
    {
      id: "music",
      label: workspaceText.music.label,
      description: workspaceText.music.description,
      meta: `${Math.round(beatClock.state.bpm ?? 0) || "--"} ${
        messages.beatClock.bpm
      }`,
      metaTone: beatClock.state.bpm ? "ok" : "neutral",
      icon: <Music size={18} />,
    },
    {
      id: "automation",
      label: workspaceText.automation.label,
      description: workspaceText.automation.description,
      meta: `${playerState.playlist.length} ${messages.hardening.clips}`,
      metaTone: "neutral",
      icon: <Sparkles size={18} />,
    },
    {
      id: "status",
      label: workspaceText.status.label,
      description: workspaceText.status.description,
      meta: messages.hardening.status[playerState.hardening.health.overall],
      metaTone: playerState.hardening.health.overall === "ok" ? "ok" : "warn",
      icon: <ShieldCheck size={18} />,
    },
    {
      id: "system",
      label: workspaceText.system.label,
      description: workspaceText.system.description,
      meta: `${playerState.logs.length} ${messages.hardening.logs}`,
      metaTone: "neutral",
      icon: <Settings size={18} />,
    },
  ];
}
