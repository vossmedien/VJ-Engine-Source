import type { Locale } from "../i18n";
import { eventSetErrorMessage } from "./eventSetMessages";
import {
  EventSetConnection,
  EventSetContent,
  EventSetEmpty,
} from "./EventSetPanelSections";
import { useEventSetPanelController } from "./useEventSetPanelController";

export function EventSetPanel({
  locale,
  onConnectionChange,
}: {
  locale: Locale;
  onConnectionChange?: (connected: boolean) => void;
}) {
  const model = useEventSetPanelController(locale, onConnectionChange);
  const runtimeError = model.error || model.status?.error;
  return (
    <section
      className={`event-set-panel${!model.connected ? " is-disconnected" : ""}`}
      aria-labelledby="event-set-curator-heading"
    >
      <EventSetConnection model={model} />
      {model.connected && !model.hasSets ? (
        <EventSetEmpty text={model.text} />
      ) : null}
      {model.connected && model.hasSets ? (
        <EventSetContent model={model} />
      ) : null}
      {model.status?.staleVersion ? (
        <p className="event-set-warning">{model.text.stale}</p>
      ) : null}
      {runtimeError ? (
        <p className="event-set-error">
          {model.text.error}: {eventSetErrorMessage(locale, runtimeError)}
        </p>
      ) : null}
    </section>
  );
}
