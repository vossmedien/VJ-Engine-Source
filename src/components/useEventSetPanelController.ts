import { useEffect, useMemo, useState } from "react";
import type { Locale } from "../i18n";
import { eventSetMessages } from "./eventSetMessages";

export type EventSetText = ReturnType<typeof eventSetMessages>;
export type EventSetOperation = () => Promise<unknown>;

export interface EventSetPanelController {
  locale: Locale;
  text: EventSetText;
  status: EventSetRuntimeStatus | null;
  selected: EventSetRuntimeStatus["sets"][number] | null;
  effectiveSelectedSetId: string;
  selectedSetId: string;
  setSelectedSetId: (value: string) => void;
  connected: boolean;
  hasSets: boolean;
  busy: boolean;
  error: string;
  spotifyControlsEnabled: boolean;
  preparation: PreparationForm;
  run: (operation: EventSetOperation) => Promise<void>;
  activate: () => void;
  prepare: () => void;
}

export interface PreparationForm {
  targetPerTrack: number;
  setTargetPerTrack: (value: number) => void;
  poolTarget: number;
  setPoolTarget: (value: number) => void;
  includeAi: boolean;
  setIncludeAi: (value: boolean) => void;
  aiBudgetUsd: number;
  setAiBudgetUsd: (value: number) => void;
  aiCostConfirmed: boolean;
  setAiCostConfirmed: (value: boolean) => void;
  invalid: boolean;
}

export function useEventSetPanelController(
  locale: Locale,
  onConnectionChange?: (connected: boolean) => void,
): EventSetPanelController {
  const runtime = useEventSetRuntime(onConnectionChange);
  const [selectedSetId, setSelectedSetId] = useState("");
  const [busy, setBusy] = useState(false);
  const preparation = useEventSetPreparationForm();
  const effectiveSelectedSetId =
    selectedSetId || runtime.status?.sets[0]?.id || "";
  const selected = useMemo(
    () =>
      runtime.status?.sets.find((set) => set.id === effectiveSelectedSetId) ??
      null,
    [effectiveSelectedSetId, runtime.status?.sets],
  );
  const run = async (operation: EventSetOperation) => {
    setBusy(true);
    runtime.setError("");
    try {
      runtime.setStatus(await refreshedStatus(operation));
    } catch (reason) {
      runtime.setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };
  return {
    locale,
    text: eventSetMessages(locale),
    status: runtime.status,
    selected,
    effectiveSelectedSetId,
    selectedSetId,
    setSelectedSetId,
    connected: Boolean(runtime.status?.connection.connected),
    hasSets: Boolean(runtime.status?.sets.length),
    busy,
    error: runtime.error,
    spotifyControlsEnabled: Boolean(
      runtime.status?.state.mode === "spotify-live" &&
      runtime.status.connection.spotifyLiveEnabled,
    ),
    preparation,
    run,
    activate: () => activateSelected(selected, runtime.status, run),
    prepare: () => prepareVisuals(preparation, run),
  };
}

export function useEventSetConnectionStatus(): boolean {
  const runtime = useEventSetRuntime();
  return Boolean(runtime.status?.connection.connected);
}

function useEventSetRuntime(onConnectionChange?: (connected: boolean) => void) {
  const [status, setStatus] = useState<EventSetRuntimeStatus | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const api = window.vjEngine;
    if (!api) return;
    let active = true;
    void api
      .getEventSetStatus()
      .then((value) => active && setStatus(value))
      .catch((reason) => active && setError(errorMessage(reason)));
    const unsubscribe = api.onEventSetStatus((value) => {
      if (active) setStatus(value);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);
  useEffect(() => {
    if (status) onConnectionChange?.(status.connection.connected);
  }, [onConnectionChange, status]);
  return { status, setStatus, error, setError };
}

export function useEventSetPreparationForm(): PreparationForm {
  const [targetPerTrack, setTargetPerTrack] = useState(2);
  const [poolTarget, setPoolTarget] = useState(24);
  const [includeAi, setIncludeAi] = useState(false);
  const [aiBudgetUsd, setAiBudgetUsd] = useState(0);
  const [aiCostConfirmed, setAiCostConfirmed] = useState(false);
  return {
    targetPerTrack,
    setTargetPerTrack,
    poolTarget,
    setPoolTarget,
    includeAi,
    setIncludeAi,
    aiBudgetUsd,
    setAiBudgetUsd,
    aiCostConfirmed,
    setAiCostConfirmed,
    invalid: includeAi && (!aiCostConfirmed || aiBudgetUsd <= 0),
  };
}

async function refreshedStatus(
  operation: EventSetOperation,
): Promise<EventSetRuntimeStatus> {
  const result = await operation();
  if (isRuntimeStatus(result)) return result;
  if (!window.vjEngine) throw new Error("event_sets_unavailable");
  return window.vjEngine.getEventSetStatus();
}

function activateSelected(
  selected: EventSetPanelController["selected"],
  status: EventSetRuntimeStatus | null,
  run: EventSetPanelController["run"],
): void {
  if (!selected || !window.vjEngine) return;
  void run(() =>
    window.vjEngine!.activateEventSet({
      eventSetId: selected.id,
      versionId: selected.latestVersionId,
      mode: status?.state.mode ?? "manual",
    }),
  );
}

function prepareVisuals(
  form: PreparationForm,
  run: EventSetPanelController["run"],
): void {
  if (!window.vjEngine) return;
  void run(() =>
    window.vjEngine!.prepareEventSet({
      targetPerTrack: form.targetPerTrack,
      poolTarget: form.poolTarget,
      includeAi: form.includeAi,
      aiBudgetUsd: form.includeAi ? form.aiBudgetUsd : 0,
      aiCostConfirmed: form.includeAi && form.aiCostConfirmed,
    }),
  );
}

function isRuntimeStatus(value: unknown): value is EventSetRuntimeStatus {
  return Boolean(
    value &&
    typeof value === "object" &&
    "connection" in value &&
    "state" in value,
  );
}

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}
