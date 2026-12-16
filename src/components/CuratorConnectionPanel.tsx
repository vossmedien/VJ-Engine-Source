import type { Locale } from "../i18n";
import { eventSetErrorMessage } from "./eventSetMessages";
import { EventSetConnection } from "./EventSetPanelSections";
import { useEventSetPanelController } from "./useEventSetPanelController";

export function CuratorConnectionPanel({ locale }: { locale: Locale }) {
  const model = useEventSetPanelController(locale);
  const runtimeError = model.error || model.status?.error;

  return (
    <section
      className={`event-set-panel${!model.connected ? " is-disconnected" : ""}`}
      aria-labelledby="event-set-curator-heading"
    >
      <EventSetConnection model={model} />
      {runtimeError ? (
        <p className="event-set-error" role="alert">
          {model.text.error}: {eventSetErrorMessage(locale, runtimeError)}
        </p>
      ) : null}
    </section>
  );
}
