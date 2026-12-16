export type SetAutopilotSourceMetadataInput = {
  runtimeMinutes: number;
  targetCount: number;
  targetDurationSeconds: number;
};

export type SetAutopilotRunFieldsInput = {
  runtimeMinutes: number;
  targetCount: number;
};

const MIN_SET_AUTOPILOT_TIMEOUT_SECONDS = 900;
const MAX_SET_AUTOPILOT_TIMEOUT_SECONDS = 3600;
const SET_AUTOPILOT_TIMEOUT_SECONDS_PER_MINUTE = 15;

export function setAutopilotTimeoutSeconds(runtimeMinutes: number): number {
  const candidate = Math.ceil(
    cleanNumber(runtimeMinutes, 120) * SET_AUTOPILOT_TIMEOUT_SECONDS_PER_MINUTE,
  );

  return clampNumber(
    candidate,
    MIN_SET_AUTOPILOT_TIMEOUT_SECONDS,
    MAX_SET_AUTOPILOT_TIMEOUT_SECONDS,
  );
}

export function setAutopilotSourceMetadata(
  input: SetAutopilotSourceMetadataInput,
): Record<string, unknown> {
  return {
    autopilot_runtime_minutes: Math.max(1, Math.round(input.runtimeMinutes)),
    autopilot_target_count: Math.max(1, Math.round(input.targetCount)),
    autopilot_target_duration_seconds: Math.max(
      1,
      Math.round(input.targetDurationSeconds),
    ),
    operation_scope: "set-autopilot",
    operation_title: "Set autopilot",
  };
}

export function setAutopilotRunFields(input: SetAutopilotRunFieldsInput): {
  sourceMetadata: Record<string, unknown>;
  timeoutSeconds: number;
} {
  const targetDurationSeconds = input.runtimeMinutes * 60;

  return {
    sourceMetadata: setAutopilotSourceMetadata({
      runtimeMinutes: input.runtimeMinutes,
      targetCount: input.targetCount,
      targetDurationSeconds,
    }),
    timeoutSeconds: setAutopilotTimeoutSeconds(input.runtimeMinutes),
  };
}

function cleanNumber(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
