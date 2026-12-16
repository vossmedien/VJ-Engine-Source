export async function waitForPlaylistCount({
  minimum,
  now = Date.now,
  pollMs = 250,
  readStatus,
  timeoutMs,
  wait = delay,
}) {
  const startedAt = now();
  let lastError = null;

  while (now() - startedAt < timeoutMs) {
    try {
      const status = await readStatus();

      if (status.playerState?.playlist?.length >= minimum) {
        return status;
      }
    } catch (error) {
      lastError = error;
    }

    await wait(pollMs);
  }

  const detail = lastError instanceof Error ? ` (${lastError.message})` : "";
  throw new Error(`VJ Engine playlist did not reach ${minimum} clips${detail}`);
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
