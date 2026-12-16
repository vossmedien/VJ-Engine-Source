import { useMemo, useState } from "react";
import type { Locale } from "../i18n";
import { eventSetMessages } from "./eventSetMessages";
import {
  useEventSetPreparationForm,
  type EventSetText,
  type PreparationForm,
} from "./useEventSetPanelController";

export interface RemoteEventSetController {
  locale: Locale;
  text: EventSetText;
  status: EventSetRuntimeStatus | null;
  selected: EventSetRuntimeStatus["sets"][number] | null;
  effectiveId: string;
  setSelectedId: (value: string) => void;
  mode: "manual" | "spotify-live";
  busy: boolean;
  error: string;
  preparation: PreparationForm;
  run: (path: string, body?: unknown) => Promise<void>;
  activate: () => void;
  prepare: () => void;
}

export function useRemoteEventSetController(
  locale: Locale,
  remoteStatus: EventSetRuntimeStatus | null,
  token: string,
): RemoteEventSetController {
  const [operationStatus, setOperationStatus] =
    useState<EventSetRuntimeStatus | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const preparation = useEventSetPreparationForm();
  const status = freshestStatus(operationStatus, remoteStatus);
  const effectiveId =
    selectedId || status?.state.activeEventSetId || status?.sets[0]?.id || "";
  const selected = useMemo(
    () => status?.sets.find((set) => set.id === effectiveId) ?? null,
    [effectiveId, status?.sets],
  );
  const run = async (path: string, body: unknown = {}) => {
    setBusy(true);
    setError("");
    try {
      const result = await request(path, token, body);
      if (isRuntimeStatus(result)) setOperationStatus(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  return {
    locale,
    text: eventSetMessages(locale),
    status,
    selected,
    effectiveId,
    setSelectedId,
    mode: status?.state.mode ?? "manual",
    busy,
    error,
    preparation,
    run,
    activate: () => activateSelected(selected, status, run),
    prepare: () => prepareVisuals(preparation, run),
  };
}

function freshestStatus(
  operation: EventSetRuntimeStatus | null,
  remote: EventSetRuntimeStatus | null,
): EventSetRuntimeStatus | null {
  return operation && (!remote || operation.updatedAt > remote.updatedAt)
    ? operation
    : remote;
}

function activateSelected(
  selected: RemoteEventSetController["selected"],
  status: EventSetRuntimeStatus | null,
  run: RemoteEventSetController["run"],
): void {
  if (!selected) return;
  void run("activate", {
    eventSetId: selected.id,
    versionId: selected.latestVersionId,
    mode: status?.state.mode ?? "manual",
  });
}

function prepareVisuals(
  form: PreparationForm,
  run: RemoteEventSetController["run"],
): void {
  void run("prepare", {
    targetPerTrack: form.targetPerTrack,
    poolTarget: form.poolTarget,
    includeAi: form.includeAi,
    aiBudgetUsd: form.includeAi ? form.aiBudgetUsd : 0,
    aiCostConfirmed: form.includeAi && form.aiCostConfirmed,
  });
}

async function request(
  path: string,
  token: string,
  body: unknown,
): Promise<unknown> {
  const response = await fetch(
    `/api/event-sets/${path}?token=${encodeURIComponent(token)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  const payload = (await response.json()) as {
    ok?: boolean;
    error?: string;
    result?: unknown;
  };
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error ?? "event_set_request_failed");
  }
  return payload.result;
}

function isRuntimeStatus(value: unknown): value is EventSetRuntimeStatus {
  return Boolean(
    value && typeof value === "object" && "state" in value && "sets" in value,
  );
}
