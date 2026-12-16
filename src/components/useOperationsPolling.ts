import { useEffect, useRef } from "react";

type UseOperationsPollingOptions = {
  aiJobs: AiVideoJobStatus[];
  eventRuns: EventModeRunStatus[];
  refreshLibrary: () => void;
  reload: () => Promise<void>;
};

export function useOperationsPolling({
  aiJobs,
  eventRuns,
  refreshLibrary,
  reload,
}: UseOperationsPollingOptions): void {
  const refreshedAiJobIdsRef = useRef<Set<string>>(new Set());
  const refreshedEventRunIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      if (!cancelled) {
        void reload();
      }
    };
    const initialTimer = window.setTimeout(refresh, 0);
    const timer = window.setInterval(refresh, 3000);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
    };
  }, [reload]);

  useEffect(() => {
    retainVisibleIds(refreshedAiJobIdsRef.current, aiJobs);
    retainVisibleIds(refreshedEventRunIdsRef.current, eventRuns);
    let shouldRefreshLibrary = false;

    for (const job of aiJobs) {
      if (
        job.status === "completed" &&
        job.assetId &&
        !refreshedAiJobIdsRef.current.has(job.id)
      ) {
        refreshedAiJobIdsRef.current.add(job.id);
        shouldRefreshLibrary = true;
      }
    }

    for (const run of eventRuns) {
      if (
        run.status === "completed" &&
        !refreshedEventRunIdsRef.current.has(run.id)
      ) {
        refreshedEventRunIdsRef.current.add(run.id);
        shouldRefreshLibrary = true;
      }
    }

    if (shouldRefreshLibrary) {
      refreshLibrary();
    }
  }, [aiJobs, eventRuns, refreshLibrary]);
}

function retainVisibleIds(
  observedIds: Set<string>,
  items: ReadonlyArray<{ id: string }>,
): void {
  const visibleIds = new Set(items.map((item) => item.id));

  for (const id of observedIds) {
    if (!visibleIds.has(id)) {
      observedIds.delete(id);
    }
  }
}
