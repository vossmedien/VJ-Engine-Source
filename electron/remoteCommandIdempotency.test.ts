import { describe, expect, it, vi } from "vitest";
import {
  parseRemoteCommandIdempotencyKey,
  remoteCommandFingerprint,
  RemoteCommandIdempotencyCache,
} from "./remoteCommandIdempotency";

describe("remote command idempotency", () => {
  it("accepts a bounded protocol key and treats the header as optional", () => {
    expect(parseRemoteCommandIdempotencyKey(undefined)).toEqual({
      error: null,
      key: null,
    });
    expect(parseRemoteCommandIdempotencyKey("output-soak:run-1")).toEqual({
      error: null,
      key: "output-soak:run-1",
    });
    expect(parseRemoteCommandIdempotencyKey("short")).toEqual({
      error: "invalid_idempotency_key",
      key: null,
    });
    expect(parseRemoteCommandIdempotencyKey(["one", "two"])).toEqual({
      error: "invalid_idempotency_key",
      key: null,
    });
  });

  it("returns the first result without executing a duplicate command", () => {
    const cache = new RemoteCommandIdempotencyCache<{ ok: boolean }>();
    const operation = vi.fn(() => ({ ok: true }));

    expect(cache.execute("output-soak:1", "payload-a", operation)).toEqual({
      deduplicated: false,
      kind: "result",
      result: { ok: true },
    });
    expect(cache.execute("output-soak:1", "payload-a", operation)).toEqual({
      deduplicated: true,
      kind: "result",
      result: { ok: true },
    });
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("fingerprints equivalent JSON independently of property order", () => {
    expect(
      remoteCommandFingerprint({
        command: "trigger-scheduler-switch",
        frame: { beat: 4, phase: 0 },
      }),
    ).toBe(
      remoteCommandFingerprint({
        frame: { phase: 0, beat: 4 },
        command: "trigger-scheduler-switch",
      }),
    );
    expect(remoteCommandFingerprint({ command: "one" })).not.toBe(
      remoteCommandFingerprint({ command: "two" }),
    );
  });

  it("rejects reuse of a key for a different payload", () => {
    const cache = new RemoteCommandIdempotencyCache<{ ok: boolean }>();
    const operation = vi.fn(() => ({ ok: true }));
    cache.execute("output-soak:1", "payload-a", operation);

    expect(cache.execute("output-soak:1", "payload-b", operation)).toEqual({
      deduplicated: false,
      kind: "conflict",
    });
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("evicts only the oldest key after the configured bound", () => {
    const cache = new RemoteCommandIdempotencyCache<number>(2);
    const operation = vi.fn(() => 1);
    cache.execute("output-soak:1", "one", operation);
    cache.execute("output-soak:2", "two", operation);
    cache.execute("output-soak:3", "three", operation);
    cache.execute("output-soak:2", "two", operation);
    cache.execute("output-soak:1", "one", operation);

    expect(operation).toHaveBeenCalledTimes(4);
  });

  it("clears keys at a server lifecycle boundary", () => {
    const cache = new RemoteCommandIdempotencyCache<number>();
    const operation = vi.fn(() => 1);
    cache.execute("output-soak:1", "one", operation);
    cache.clear();
    cache.execute("output-soak:1", "one", operation);

    expect(operation).toHaveBeenCalledTimes(2);
  });
});
