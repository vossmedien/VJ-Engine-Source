import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export function createCachedProcessNameProbe(
  processName: string,
  options: {
    cacheMs?: number;
    timeoutMs?: number;
  } = {},
): () => Promise<boolean> {
  const cacheMs = options.cacheMs ?? 1_500;
  const timeoutMs = options.timeoutMs ?? 1_000;
  let cache = { checkedAt: 0, running: false };
  let inFlight: Promise<boolean> | null = null;

  return async () => {
    const now = Date.now();
    if (now - cache.checkedAt < cacheMs) return cache.running;
    inFlight ??= execFileAsync("/usr/bin/pgrep", ["-x", processName], {
      encoding: "utf8",
      timeout: timeoutMs,
    })
      .then(({ stdout }) => Boolean(stdout.trim()))
      .catch(() => false)
      .then((running) => {
        cache = { checkedAt: Date.now(), running };
        return running;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };
}
