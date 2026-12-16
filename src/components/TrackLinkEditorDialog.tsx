import { Loader2, Music, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import type {
  LibraryTrackChoice,
  LibraryTrackLinkState,
} from "../lib/libraryTrackLinkTypes";
import { TrackMultiSelect } from "./TrackMultiSelect";
import { useModalDialog } from "./useModalDialog";

export function TrackLinkEditorDialog({
  clip,
  messages,
  onClose,
  onSaved,
}: {
  clip: MediaClip | null;
  messages: Messages;
  onClose: () => void;
  onSaved: () => void;
}) {
  if (!clip?.assetId) return null;
  return (
    <TrackLinkEditorForm
      assetId={clip.assetId}
      key={clip.assetId}
      clip={clip}
      messages={messages}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

function TrackLinkEditorForm({
  assetId,
  clip,
  messages,
  onClose,
  onSaved,
}: {
  assetId: string;
  clip: MediaClip;
  messages: Messages;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [catalog, setCatalog] = useState<LibraryTrackChoice[]>([]);
  const [state, setState] = useState<LibraryTrackLinkState | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useModalDialog<HTMLElement>({
    initialFocusRef: closeButtonRef,
    onClose: () => {
      if (!pending) onClose();
    },
  });

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!window.vjEngine) return;
      try {
        const [catalogResult, stateResult] = await Promise.all([
          window.vjEngine.getLibraryTrackCatalog(),
          window.vjEngine.getLibraryTrackLinks(assetId),
        ]);
        if (cancelled) return;
        setCatalog(catalogResult.choices);
        setState(stateResult);
        setSelectedIds(
          stateResult.links
            .filter((link) => link.manual)
            .map((link) => link.canonicalTrackId),
        );
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error ? loadError.message : String(loadError),
          );
        }
      } finally {
        if (!cancelled) setPending(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [assetId]);

  const readOnlyLinks = useMemo(
    () =>
      state?.links.filter((link) =>
        link.sources.some((source) => source.kind !== "manual"),
      ) ?? [],
    [state],
  );

  const save = async () => {
    if (!window.vjEngine || !state) return;
    setPending(true);
    setError("");
    try {
      const response = await window.vjEngine.updateLibraryTrackLinks(assetId, {
        canonicalTrackIds: selectedIds,
        revision: state.revision,
      });
      if (!response.ok) {
        setState(response.current);
        setSelectedIds(
          response.current.links
            .filter((link) => link.manual)
            .map((link) => link.canonicalTrackId),
        );
        setError(messages.operations.trackLinksConflict);
        return;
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
        aria-labelledby="track-link-dialog-title"
        aria-modal="true"
        className="delete-dialog track-link-editor-dialog"
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="track-link-editor-heading">
          <div>
            <h2 id="track-link-dialog-title">
              {messages.operations.editTrackLinks}
            </h2>
            <p>{clip.title}</p>
          </div>
          <button
            ref={closeButtonRef}
            disabled={pending}
            title={messages.library.cancel}
            type="button"
            onClick={onClose}
          >
            <X size={17} />
          </button>
        </div>
        {error ? <p className="library-error">{error}</p> : null}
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
            {pending ? <Loader2 className="spin-icon" size={15} /> : null}
            {messages.operations.saveTrackLinks}
          </button>
        </div>
      </section>
    </div>
  );
}
