import type { TelemetryEvent } from "./playerTypes";

type LogCarrier = {
  logs: TelemetryEvent[];
};

export function appendLog<TState extends LogCarrier>(
  state: TState,
  level: TelemetryEvent["level"],
  message: string,
): TState {
  return {
    ...state,
    logs: [createTelemetryEvent(level, message), ...state.logs].slice(0, 16),
  };
}

export function createTelemetryEvent(
  level: TelemetryEvent["level"],
  message: string,
): TelemetryEvent {
  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    level,
    message,
    at: new Date().toISOString(),
  };
}
