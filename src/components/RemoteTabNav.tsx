import { Gauge, ListMusic, ShieldCheck, SkipForward, Zap } from "lucide-react";
import type { KeyboardEvent } from "react";
import type { Locale, Messages } from "../i18n";
import { eventSetMessages } from "./eventSetMessages";
import { RemoteTabButton } from "./RemoteShellParts";
import type { RemoteTabId } from "./remoteTabOrder";

type RemoteTabNavProps = {
  activeTab: RemoteTabId;
  locale: Locale;
  mediaTab: { accessibleLabel?: string; meta?: string };
  messages: Messages;
  onChange: (tab: RemoteTabId, index: number) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, index: number) => void;
  registerTab: (tab: RemoteTabId, element: HTMLButtonElement | null) => void;
};

export function RemoteTabNav({
  activeTab,
  locale,
  mediaTab,
  messages,
  onChange,
  onKeyDown,
  registerTab,
}: RemoteTabNavProps) {
  return (
    <nav
      aria-label={messages.remote.navigationLabel}
      aria-orientation="horizontal"
      className="remote-tabs"
      role="tablist"
    >
      <RemoteTabButton
        active={activeTab === "live"}
        buttonRef={(element) => registerTab("live", element)}
        icon={<Gauge size={16} />}
        label={messages.remote.tabs.live}
        panelId="remote-panel-live"
        tabId="remote-tab-live"
        onClick={() => onChange("live", 0)}
        onKeyDown={(event) => onKeyDown(event, 0)}
      />
      <RemoteTabButton
        active={activeTab === "queue"}
        buttonRef={(element) => registerTab("queue", element)}
        icon={<SkipForward size={16} />}
        label={messages.remote.tabs.queue}
        meta={mediaTab.meta}
        metaAccessibleLabel={mediaTab.accessibleLabel}
        panelId="remote-panel-queue"
        tabId="remote-tab-queue"
        onClick={() => onChange("queue", 1)}
        onKeyDown={(event) => onKeyDown(event, 1)}
      />
      <RemoteTabButton
        active={activeTab === "sets"}
        buttonRef={(element) => registerTab("sets", element)}
        icon={<ListMusic size={16} />}
        label={eventSetMessages(locale).nav}
        panelId="remote-panel-sets"
        tabId="remote-tab-sets"
        onClick={() => onChange("sets", 2)}
        onKeyDown={(event) => onKeyDown(event, 2)}
      />
      <RemoteTabButton
        active={activeTab === "create"}
        buttonRef={(element) => registerTab("create", element)}
        icon={<Zap size={16} />}
        label={messages.remote.tabs.create}
        panelId="remote-panel-create"
        tabId="remote-tab-create"
        onClick={() => onChange("create", 3)}
        onKeyDown={(event) => onKeyDown(event, 3)}
      />
      <RemoteTabButton
        active={activeTab === "system"}
        buttonRef={(element) => registerTab("system", element)}
        icon={<ShieldCheck size={16} />}
        label={messages.remote.tabs.system}
        panelId="remote-panel-system"
        tabId="remote-tab-system"
        onClick={() => onChange("system", 4)}
        onKeyDown={(event) => onKeyDown(event, 4)}
      />
    </nav>
  );
}
