export type RemoteCommandIdempotencyKey =
  | { error: "invalid_idempotency_key"; key: null }
  | { error: null; key: string | null };

export type RemoteCommandIdempotencyResult<T> =
  | { deduplicated: boolean; kind: "result"; result: T }
  | { deduplicated: false; kind: "conflict" };

export function parseRemoteCommandIdempotencyKey(
  value: string | string[] | undefined,
): RemoteCommandIdempotencyKey {
  if (value === undefined) {
    return { error: null, key: null };
  }
  if (
    Array.isArray(value) ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,127}$/.test(value)
  ) {
    return { error: "invalid_idempotency_key", key: null };
  }
  return { error: null, key: value };
}

export function remoteCommandFingerprint(payload: unknown): string {
  return createHash("sha256").update(canonicalJson(payload)).digest("hex");
}

export class RemoteCommandIdempotencyCache<T> {
  private readonly entries = new Map<
    string,
    { fingerprint: string; result: T }
  >();

  constructor(private readonly limit = 2_048) {}

  clear(): void {
    this.entries.clear();
  }

  execute(
    key: string | null,
    fingerprint: string,
    operation: () => T,
  ): RemoteCommandIdempotencyResult<T> {
    if (!key) {
      return { deduplicated: false, kind: "result", result: operation() };
    }

    const existing = this.entries.get(key);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        return { deduplicated: false, kind: "conflict" };
      }
      return { deduplicated: true, kind: "result", result: existing.result };
    }

    const result = operation();
    this.entries.set(key, { fingerprint, result });
    while (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (!oldest) break;
      this.entries.delete(oldest);
    }
    return { deduplicated: false, kind: "result", result };
  }
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
import { createHash } from "node:crypto";
