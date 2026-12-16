export type PendingRemoteAutopilot = {
  abortController: AbortController;
  cancelled: boolean;
  curatorRunIds: Set<string>;
  eventRunIds: Set<string>;
};

export function createPendingRemoteAutopilot(): PendingRemoteAutopilot {
  return {
    abortController: new AbortController(),
    cancelled: false,
    curatorRunIds: new Set(),
    eventRunIds: new Set(),
  };
}

export async function cancelTrackedRemoteAutopilot(
  tracker: PendingRemoteAutopilot,
  token: string,
): Promise<void> {
  const paths = [
    ...[...tracker.curatorRunIds].map((id) => `/api/curator/runs/${id}/cancel`),
    ...[...tracker.eventRunIds].map(
      (id) => `/api/event-mode/runs/${id}/cancel`,
    ),
  ];

  await Promise.all(
    [...new Set(paths)].map((path) =>
      postRemoteRun<unknown>({ path, token, body: {} }),
    ),
  );
}

export async function postRemoteRun<TValue>({
  body,
  path,
  signal,
  token,
}: {
  body: unknown;
  path: string;
  signal?: AbortSignal;
  token: string;
}): Promise<TValue | null> {
  const response = await fetch(`${path}?token=${encodeURIComponent(token)}`, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as {
    ok?: boolean;
    error?: string;
    run?: TValue;
  };

  if (!payload.ok) {
    throw new Error(payload.error ?? "Remote command failed.");
  }

  return payload.run ?? null;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
