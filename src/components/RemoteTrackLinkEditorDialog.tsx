import { Loader2, Music, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import type {
  LibraryTrackChoice,
  LibraryTrackLinkState,
} from "../lib/libraryTrackLinkTypes";
import { TrackMultiSelect } from "./TrackMultiSelect";
import { useModalDialog } from "./useModalDialog";

type ApiPayload<T> = {
  ok?: boolean;
  result?: T;
  error?: string;
  current?: LibraryTrackLinkState;
};

export function RemoteTrackLinkEditorDialog({
  clip,
  messages,
  onClose,
  onSaved,
  token,
}: {
  clip: MediaClip | null;
  messages: Messages;
  onClose: () => void;
  onSaved: () => void;
  token: string;
}) {
  const assetId = clip?.assetId ?? "";
  const [catalog, setCatalog] = useState<LibraryTrackChoice[]>([]);
  const [state, setState] = useState<LibraryTrackLinkState | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useModalDialog<HTMLElement>({
    enabled: Boolean(clip && assetId),
    initialFocusRef: closeButtonRef,
    onClose: () => {
      if (!pending) onClose();
    },
  });
  const applyState = useCallback((next: LibraryTrackLinkState) => {
    setState(next);
    setSelectedIds(
      next.links
        .filter((link) => link.manual)
        .map((link) => link.canonicalTrackId),
    );
  }, []);

  useEffect(() => {
    if (!assetId || !token) return;
    let cancelled = false;
    const load = async () => {
      setPending(true);
      try {
        const [catalogResponse, stateResponse] = await Promise.all([
          fetch(
            `/api/library/track-catalog?token=${encodeURIComponent(token)}`,
          ),
          fetch(
            `/api/library/assets/${encodeURIComponent(assetId)}/track-links?token=${encodeURIComponent(token)}`,
          ),
        ]);
        const catalogPayload = (await catalogResponse.json()) as ApiPayload<{
          choices: LibraryTrackChoice[];
        }>;
        const statePayload =
          (await stateResponse.json()) as ApiPayload<LibraryTrackLinkState>;
        if (
          !catalogPayload.ok ||
          !statePayload.ok ||
          !catalogPayload.result ||
          !statePayload.result
        ) {
          throw new Error(
            statePayload.error ??
              catalogPayload.error ??
              "track_links_unavailable",
          );
        }
        if (!cancelled) {
          setCatalog(catalogPayload.result.choices);
          applyState(statePayload.result);
        }
      } catch (loadError) {
        if (!cancelled)
          setError(
            loadError instanceof Error ? loadError.message : String(loadError),
          );
      } finally {
        if (!cancelled) setPending(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [applyState, assetId, token]);

  const readOnlyLinks = useMemo(
    () =>
      state?.links.filter((link) =>
        link.sources.some((source) => source.kind !== "manual"),
      ) ?? [],
    [state],
  );

  if (!clip || !assetId) return null;

  const save = async () => {
    if (!state) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch(
        `/api/library/assets/${encodeURIComponent(assetId)}/track-links?token=${encodeURIComponent(token)}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            canonicalTrackIds: selectedIds,
            revision: state.revision,
          }),
        },
      );
      const payload =
        (await response.json()) as ApiPayload<LibraryTrackLinkState>;
      if (response.status === 409 && payload.current) {
        applyState(payload.current);
        setError(messages.operations.trackLinksConflict);
        return;
      }
      if (!payload.ok || !payload.result) {
        throw new Error(payload.error ?? "track_link_request_failed");
      }
      onSaved();
      onClose();
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : String(saveError),
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <div
      className="delete-dialog-backdrop"
      role="presentation"
      onClick={pending ? undefined : onClose}
    >
      <section
        aria-labelledby="remote-track-link-dialog-title"
        aria-modal="true"
        className="delete-dialog track-link-editor-dialog remote-track-link-editor"
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="track-link-editor-heading">
          <div>
            <h2 id="remote-track-link-dialog-title">
              {messages.operations.editTrackLinks}
            </h2>
            <p>{clip.title}</p>
          </div>
          <button
            aria-label={messages.library.cancel}
            ref={closeButtonRef}
            disabled={pending}
            title={messages.library.cancel}
            type="button"
            onClick={onClose}
          >
            <X size={17} />
          </button>
        </div>
        {error ? <p className="remote-error">{error}</p> : null}
        {readOnlyLinks.length ? (
          <div className="track-readonly-links">
            <span>
              <Music size={14} />
              {messages.operations.automaticTrackLinksReadOnly}
            </span>
            {readOnlyLinks.map((link) => (
              <strong key={link.canonicalTrackId}>{link.label}</strong>
            ))}
          </div>
        ) : null}
        {pending && !state ? (
          <div className="track-link-editor-loading">
            <Loader2 className="spin-icon" size={20} />
          </div>
        ) : (
          <TrackMultiSelect
            choices={catalog}
            disabled={pending}
            messages={messages}
            selectedIds={selectedIds}
            onChange={setSelectedIds}
          />
        )}
        <div className="delete-dialog-actions">
          <button disabled={pending} type="button" onClick={onClose}>
            {messages.library.cancel}
          </button>
          <button
            disabled={pending || !state}
            type="button"
            onClick={() => void save()}
          >
            {messages.operations.saveTrackLinks}
          </button>
        </div>
      </section>
    </div>
  );
}
