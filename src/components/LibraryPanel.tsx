import {
  Check,
  Edit3,
  Folder,
  FolderOpen,
  ListPlus,
  Search,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Locale, Messages } from "../i18n";
import { clipMatchesSearch } from "../lib/clipSearch";
import type { MediaClip, PlayerState } from "../lib/player";
import { LibraryClipRow } from "./LibraryClipRow";
import { LibraryDialogs, type LibraryDialogState } from "./LibraryDialogs";
import {
  buildLibraryFolders,
  clipHasLibraryReviewFlag,
  queueableBatchClips,
  type SortId,
  sortClips,
  sortIds,
  virtualFolderIds,
} from "./libraryPanelFolders";
import { libraryMoveFeedback } from "./libraryPanelFeedback";
import { formatText, type OperationFeedback } from "./operationFeedbackLogic";
import { useLibraryTrackLinkEditor } from "./useTrackLinkEditor";
import { VirtualizedList } from "./VirtualizedList";

type LibraryPanelProps = {
  clips: MediaClip[];
  locale: Locale;
  playerState: PlayerState;
  messages: Messages;
  refreshLibrary: () => void;
  onActionFeedback: (feedback: Omit<OperationFeedback, "id">) => void;
  onPlayClip: (clip: MediaClip) => void;
  onQueueClip: (clip: MediaClip) => void;
  onQueueClips: (clips: MediaClip[]) => void;
};

export function LibraryPanel({
  clips,
  locale,
  playerState,
  messages,
  refreshLibrary,
  onActionFeedback,
  onPlayClip,
  onQueueClip,
  onQueueClips,
}: LibraryPanelProps) {
  const [activeFolder, setActiveFolder] = useState<string>("all");
  const [customFolders, setCustomFolders] = useState<LibraryFolder[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortId, setSortId] = useState<SortId>("newest");
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<LibraryDialogState | null>(null);
  const [dialogPending, setDialogPending] = useState(false);
  const [pendingDeletedAssetIds, setPendingDeletedAssetIds] = useState<
    Set<string>
  >(() => new Set());
  const [previewClipId, setPreviewClipId] = useState<string | null>(null);
  const trackEditor = useLibraryTrackLinkEditor(
    messages,
    refreshLibrary,
    onActionFeedback,
  );
  const [selectedClipIds, setSelectedClipIds] = useState<Set<string>>(
    () => new Set(),
  );
  const visibleSourceClips = useMemo(
    () =>
      clips.filter((clip) => {
        const assetId = clip.assetId ?? clip.id;

        return !pendingDeletedAssetIds.has(assetId);
      }),
    [clips, pendingDeletedAssetIds],
  );
  const folders = useMemo(
    () => buildLibraryFolders(visibleSourceClips, customFolders),
    [visibleSourceClips, customFolders],
  );
  const visibleClips = useMemo(
    () =>
      sortClips(
        (folders[activeFolder] ?? []).filter((clip) =>
          clipMatchesSearch(clip, searchQuery),
        ),
        sortId,
      ),
    [activeFolder, folders, searchQuery, sortId],
  );

  useEffect(() => {
    let cancelled = false;

    void window.vjEngine?.listLibraryFolders().then((items) => {
      if (!cancelled) {
        setCustomFolders(items);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [visibleSourceClips]);

  const selectedClips = visibleClips.filter((clip) =>
    selectedClipIds.has(clip.id),
  );
  const allVisibleSelected =
    visibleClips.length > 0 &&
    visibleClips.every((clip) => selectedClipIds.has(clip.id));

  const queueBatch = (batch: MediaClip[]) => {
    const queueable = queueableBatchClips(batch, playerState.playlist);

    if (!queueable.length) {
      onActionFeedback({
        detail: messages.library.queueBatchNoopDetail,
        title: messages.library.queueToastTitle,
        tone: "info",
      });
      return;
    }

    onQueueClips(queueable);
    setSelectedClipIds((current) => {
      const next = new Set(current);
      for (const clip of queueable) {
        next.delete(clip.id);
      }
      return next;
    });
  };

  const toggleVisibleSelection = () => {
    setSelectedClipIds((current) => {
      const next = new Set(current);

      for (const clip of visibleClips) {
        if (allVisibleSelected) {
          next.delete(clip.id);
        } else {
          next.add(clip.id);
        }
      }

      return next;
    });
  };

  const createFolder = async (name: string): Promise<boolean> => {
    if (!window.vjEngine) {
      return false;
    }

    try {
      const folder = await window.vjEngine.createLibraryFolder(name);
      setCustomFolders((current) => [...current, folder]);
      setActiveFolder(folder.id);
      setError("");
      onActionFeedback({
        tone: "success",
        title: messages.library.folderCreatedToastTitle,
        detail: formatText(messages.library.folderCreatedToastDetail, {
          name: folder.name,
        }),
      });
      return true;
    } catch {
      setError(messages.library.saveFailed);
      return false;
    }
  };

  const renameFolder = async (
    folder: LibraryFolder,
    name: string,
  ): Promise<boolean> => {
    if (!window.vjEngine) {
      return false;
    }

    try {
      const renamed = await window.vjEngine.renameLibraryFolder(
        folder.id,
        name,
      );
      setCustomFolders((current) =>
        current.map((item) => (item.id === renamed.id ? renamed : item)),
      );
      setError("");
      onActionFeedback({
        tone: "success",
        title: messages.library.folderRenamedToastTitle,
        detail: formatText(messages.library.folderRenamedToastDetail, {
          name: renamed.name,
        }),
      });
      return true;
    } catch {
      setError(messages.library.saveFailed);
      return false;
    }
  };

  const updateAsset = async (
    clip: MediaClip,
    patch: LibraryAssetPatch,
    feedback?: Omit<OperationFeedback, "id">,
  ): Promise<boolean> => {
    if (!clip.assetId || !window.vjEngine) {
      return false;
    }

    try {
      await window.vjEngine.updateLibraryAsset(clip.assetId, patch);
      refreshLibrary();
      setError("");
      if (feedback) {
        onActionFeedback(feedback);
      }
      return true;
    } catch {
      setError(messages.library.saveFailed);
      return false;
    }
  };

  const deleteAsset = async (clip: MediaClip): Promise<boolean> => {
    if (!clip.assetId || !window.vjEngine) {
      return false;
    }

    const assetId = clip.assetId;
    setPendingDeletedAssetIds((current) => new Set(current).add(assetId));

    try {
      await window.vjEngine.deleteLibraryAsset(assetId);
      refreshLibrary();
      setError("");
      onActionFeedback({
        tone: "success",
        title: messages.library.deleteToastTitle,
        detail: formatText(messages.library.deleteToastDetail, {
          title: clip.title,
        }),
      });
      return true;
    } catch {
      setPendingDeletedAssetIds((current) => {
        const next = new Set(current);
        next.delete(assetId);
        return next;
      });
      setError(messages.library.deleteClipFailed);
      return false;
    }
  };

  const acceptReview = async (clip: MediaClip): Promise<boolean> => {
    if (!clip.assetId || !window.vjEngine) {
      return false;
    }

    try {
      await window.vjEngine.acceptLibraryAssetReview(clip.assetId);
      refreshLibrary();
      setError("");
      onActionFeedback({
        tone: "success",
        title: messages.library.reviewAcceptedToastTitle,
        detail: formatText(messages.library.reviewAcceptedToastDetail, {
          title: clip.title,
        }),
      });
      return true;
    } catch {
      setError(messages.library.saveFailed);
      return false;
    }
  };

  const selectedCustomFolder = customFolders.some(
    (folder) => folder.id === activeFolder,
  );
  const activeCustomFolder = customFolders.find(
    (folder) => folder.id === activeFolder,
  );

  const submitDialogName = async (
    activeDialog: Exclude<LibraryDialogState, { kind: "delete-clip" }>,
    value: string,
  ) => {
    setDialogPending(true);

    try {
      let saved = false;

      if (activeDialog.kind === "create-folder") {
        saved = await createFolder(value);
      } else if (activeDialog.kind === "rename-folder") {
        saved = await renameFolder(activeDialog.folder, value);
      } else {
        saved = await updateAsset(
          activeDialog.clip,
          { title: value },
          {
            detail: formatText(messages.library.clipRenamedToastDetail, {
              title: value,
            }),
            title: messages.library.clipRenamedToastTitle,
            tone: "success",
          },
        );
      }

      if (saved) {
        setDialog(null);
      }
    } finally {
      setDialogPending(false);
    }
  };

  const confirmDelete = async (clip: MediaClip) => {
    setDialogPending(true);

    try {
      if (await deleteAsset(clip)) {
        setDialog(null);
      }
    } finally {
      setDialogPending(false);
    }
  };

  return (
    <section className="library-panel" aria-labelledby="library-heading">
      <div className="panel-heading">
        <div>
          <h2 id="library-heading">{messages.library.title}</h2>
          <p>{messages.library.subtitle}</p>
        </div>
        <span className="library-count">{visibleClips.length}</span>
      </div>

      {error ? <p className="library-error">{error}</p> : null}

      <div className="library-toolbar">
        <label className="library-search">
          <Search size={16} />
          <input
            aria-label={messages.library.search}
            placeholder={messages.library.search}
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.currentTarget.value)}
          />
          {searchQuery ? (
            <button
              aria-label={messages.library.clearSearch}
              title={messages.library.clearSearch}
              type="button"
              onClick={() => setSearchQuery("")}
            >
              <X size={15} />
            </button>
          ) : null}
        </label>
        <label className="library-sort">
          <span>{messages.library.sortBy}</span>
          <select
            value={sortId}
            onChange={(event) => setSortId(event.currentTarget.value as SortId)}
          >
            {sortIds.map((id) => (
              <option key={id} value={id}>
                {messages.library.sortOptions[id]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="library-batch-actions">
        <button
          disabled={visibleClips.length === 0}
          type="button"
          onClick={toggleVisibleSelection}
        >
          <Check size={15} />
          <span>
            {allVisibleSelected
              ? messages.library.clearSelection
              : messages.library.selectVisible}
          </span>
        </button>
        <button
          disabled={selectedClips.length === 0}
          type="button"
          onClick={() => queueBatch(selectedClips)}
        >
          <ListPlus size={15} />
          <span>{messages.library.queueSelected}</span>
          {selectedClips.length ? (
            <strong>{selectedClips.length}</strong>
          ) : null}
        </button>
        <button
          disabled={visibleClips.length === 0}
          type="button"
          onClick={() => queueBatch(visibleClips)}
        >
          <Folder size={15} />
          <span>{messages.library.queueFolder}</span>
          <strong>{visibleClips.length}</strong>
        </button>
      </div>

      <div className="library-layout">
        <aside className="library-folder-pane">
          <div className="library-folder-actions">
            <button
              type="button"
              onClick={() =>
                setDialog({ kind: "create-folder", initialValue: "" })
              }
            >
              <Folder size={15} />
              <span>{messages.library.createFolder}</span>
            </button>
            <button
              disabled={!selectedCustomFolder}
              type="button"
              onClick={() => {
                if (activeCustomFolder) {
                  setDialog({
                    kind: "rename-folder",
                    folder: activeCustomFolder,
                    initialValue: activeCustomFolder.name,
                  });
                }
              }}
            >
              <Edit3 size={15} />
              <span>{messages.library.renameFolder}</span>
            </button>
          </div>
          <nav
            className="library-folders"
            aria-label={messages.library.allFolders}
          >
            {[
              ...virtualFolderIds.map((id) => ({
                id,
                label: messages.library.folders[id],
              })),
              ...customFolders.map((folder) => ({
                id: folder.id,
                label: folder.name,
              })),
            ].map((folder) => {
              const isActive = folder.id === activeFolder;

              return (
                <button
                  className={isActive ? "active" : ""}
                  key={folder.id}
                  type="button"
                  onClick={() => setActiveFolder(folder.id)}
                >
                  {isActive ? <FolderOpen size={16} /> : <Folder size={16} />}
                  <span>{folder.label}</span>
                  <strong>{folders[folder.id]?.length ?? 0}</strong>
                </button>
              );
            })}
          </nav>
        </aside>

        {visibleClips.length === 0 ? (
          <div className="library-clip-list">
            <p className="library-empty">{messages.library.noClips}</p>
          </div>
        ) : (
          <VirtualizedList
            className="library-clip-list"
            estimateSize={106}
            getItemKey={(clip) => clip.id}
            items={visibleClips}
            renderItem={(clip) => (
              <LibraryClipRow
                canAcceptReview={clipHasLibraryReviewFlag(clip)}
                clip={clip}
                folders={customFolders}
                locale={locale}
                messages={messages}
                previewOpen={previewClipId === clip.id}
                selected={clip.id === playerState.selectedClipId}
                selectedForBatch={selectedClipIds.has(clip.id)}
                trackContext={playerState.controls.trackContext}
                onDelete={() => setDialog({ kind: "delete-clip", clip })}
                onEditTrackLinks={() => trackEditor.open(clip)}
                onMove={(folderId) =>
                  void updateAsset(
                    clip,
                    { folderId },
                    libraryMoveFeedback(
                      clip,
                      folderId,
                      customFolders,
                      messages,
                    ),
                  )
                }
                onPlay={() => onPlayClip(clip)}
                onQueue={() => onQueueClip(clip)}
                onRename={() =>
                  setDialog({
                    kind: "rename-clip",
                    clip,
                    initialValue: clip.title,
                  })
                }
                onAcceptReview={() => void acceptReview(clip)}
                onTogglePreview={() =>
                  setPreviewClipId((current) =>
                    current === clip.id ? null : clip.id,
                  )
                }
                onToggleSelected={() =>
                  setSelectedClipIds((current) => {
                    const next = new Set(current);
                    if (next.has(clip.id)) {
                      next.delete(clip.id);
                    } else {
                      next.add(clip.id);
                    }
                    return next;
                  })
                }
              />
            )}
          />
        )}
      </div>
      <LibraryDialogs
        dialog={dialog}
        messages={messages}
        pending={dialogPending}
        onCancel={() => {
          if (!dialogPending) {
            setDialog(null);
          }
        }}
        onDelete={(clip) => void confirmDelete(clip)}
        onSubmitName={(activeDialog, value) =>
          void submitDialogName(activeDialog, value)
        }
      />
      {trackEditor.editor}
    </section>
  );
}
