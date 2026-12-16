import type { Locale } from "../i18n";
import { eventSetErrorMessage } from "./eventSetMessages";
import {
  RemoteEventSetBody,
  RemoteEventSetConnection,
} from "./RemoteEventSetPanelSections";
import { useRemoteEventSetController } from "./useRemoteEventSetController";

export function RemoteEventSetPanel({
  locale,
  status,
  token,
}: {
  locale: Locale;
  status: EventSetRuntimeStatus | null;
  token: string;
}) {
  const model = useRemoteEventSetController(locale, status, token);
  const runtimeError = model.error || model.status?.error;
  return (
    <section
      className="remote-event-sets"
      aria-labelledby="remote-event-set-title"
    >
      <RemoteEventSetConnection model={model} />
      <RemoteEventSetBody model={model} />
      {model.status?.staleVersion ? (
        <p className="remote-event-set-warning">{model.text.stale}</p>
      ) : null}
      {runtimeError ? (
        <p className="remote-event-set-error" role="alert">
          {eventSetErrorMessage(locale, runtimeError)}
        </p>
      ) : null}
    </section>
  );
}
