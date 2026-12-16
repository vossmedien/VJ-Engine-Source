import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import * as readline from "node:readline";

export type SystemAudioStartResult = {
  ok: boolean;
  error?: string;
  diagnostic?: string;
};

export type SystemAudioFrame = {
  energy: number;
  bands: {
    low: number;
    mid: number;
    high: number;
  };
};

export type SystemAudioError = {
  message: string;
  diagnostic?: string;
};

type SystemAudioHelperMessage =
  | { type: "ready"; sampleRate?: number; channels?: number }
  | {
      type: "frame";
      energy?: number;
      bands?: Partial<SystemAudioFrame["bands"]>;
    }
  | { type: "error"; message?: string };

type SystemAudioHelperControllerOptions = {
  resolveHelperPath: () => string | null;
  onFrame: (frame: SystemAudioFrame) => void;
  onError: (error: SystemAudioError) => void;
  maxStartupRestarts?: number;
  startupNoSignalMs?: number;
};

const startTimeoutMs = 8000;
const defaultMaxStartupRestarts = 2;
const defaultStartupNoSignalMs = 2800;

export class SystemAudioHelperController {
  private helper: ChildProcessWithoutNullStreams | null = null;
  private helperStart: Promise<SystemAudioStartResult> | null = null;
  private readonly helpers = new Set<ChildProcessWithoutNullStreams>();
  private readonly stoppingHelpers =
    new WeakSet<ChildProcessWithoutNullStreams>();
  private readonly frameHelpers = new WeakSet<ChildProcessWithoutNullStreams>();
  private startupRestartAttempts = 0;
  private startupSignalTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;

  constructor(private readonly options: SystemAudioHelperControllerOptions) {}

  start(): Promise<SystemAudioStartResult> {
    if (this.helper && !this.helper.killed) {
      return Promise.resolve({ ok: true });
    }

    if (this.helperStart) {
      return this.helperStart;
    }

    const helperPath = this.options.resolveHelperPath();

    if (!helperPath || !fs.existsSync(helperPath)) {
      return Promise.resolve({
        ok: false,
        error: "Native system audio helper is not available.",
      });
    }

    this.stopped = false;
    this.helperStart = this.spawnHelper(helperPath);
    return this.helperStart;
  }

  stop(): SystemAudioStartResult {
    this.stopped = true;
    this.clearStartupSignalTimer();
    this.startupRestartAttempts = 0;

    for (const child of this.helpers) {
      this.stopChild(child);
    }

    this.helper = null;
    this.helperStart = null;
    return { ok: true };
  }

  private spawnHelper(helperPath: string): Promise<SystemAudioStartResult> {
    return new Promise((resolve) => {
      const child = spawn(helperPath, [], {
        env: { ...process.env },
        stdio: ["pipe", "pipe", "pipe"],
      });
      child.stdin.end();
      this.helper = child;
      this.helpers.add(child);

      let settled = false;
      let ready = false;
      let lastDiagnostic = "";
      const settle = (result: SystemAudioStartResult) => {
        if (settled) {
          return;
        }

        settled = true;
        clearTimeout(timeout);
        this.helperStart = null;
        resolve(result);
      };
      const fail = (message: string): SystemAudioStartResult => ({
        ok: false,
        error: message,
        diagnostic: lastDiagnostic || undefined,
      });
      const timeout = setTimeout(() => {
        this.stopChild(child);
        settle(
          fail("Native system audio helper stalled during CoreAudio setup."),
        );
      }, startTimeoutMs);

      readline.createInterface({ input: child.stdout }).on("line", (line) => {
        const message = parseSystemAudioHelperMessage(line);

        if (!message) {
          return;
        }

        if (message.type === "ready") {
          ready = true;
          this.scheduleStartupSignalCheck(child, helperPath);
          settle({ ok: true, diagnostic: lastDiagnostic || undefined });
          return;
        }

        if (message.type === "error") {
          const result = fail(
            message.message || "Native system audio helper failed.",
          );
          settle(result);

          if (ready) {
            this.options.onError({
              message: result.error ?? "Native system audio helper failed.",
              diagnostic: result.diagnostic,
            });
          }
          return;
        }

        const frame = toSystemAudioFrame(message);
        this.frameHelpers.add(child);
        this.clearStartupSignalTimer();

        this.options.onFrame(frame);
      });

      readline.createInterface({ input: child.stderr }).on("line", (line) => {
        lastDiagnostic = line;
        console.error(`[system-audio-helper] ${line}`);
      });

      child.on("error", (error) => {
        settle(fail(error.message));
      });
      child.on("exit", (code, signal) => {
        this.helpers.delete(child);

        if (this.helper === child) {
          this.helper = null;
        }

        if (this.stoppingHelpers.has(child)) {
          return;
        }

        const result = fail(
          `Native system audio helper exited (${code ?? signal ?? "0"}).`,
        );

        if (!settled) {
          settle(result);
          return;
        }

        if (ready) {
          this.options.onError({
            message: result.error ?? "Native system audio helper exited.",
            diagnostic: result.diagnostic,
          });
        }
      });
    });
  }

  private stopChild(child: ChildProcessWithoutNullStreams | null): void {
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      return;
    }

    this.stoppingHelpers.add(child);

    if (!child.killed) {
      child.kill("SIGTERM");
    }

    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
    }, 1000);
  }

  private scheduleStartupSignalCheck(
    child: ChildProcessWithoutNullStreams,
    helperPath: string,
  ): void {
    this.clearStartupSignalTimer();

    this.startupSignalTimer = setTimeout(() => {
      this.startupSignalTimer = null;

      if (
        this.stopped ||
        this.helper !== child ||
        child.killed ||
        this.frameHelpers.has(child) ||
        this.startupRestartAttempts >= this.maxStartupRestarts()
      ) {
        return;
      }

      this.startupRestartAttempts += 1;
      this.stopChild(child);
      this.helper = null;
      this.helperStart = this.spawnHelper(helperPath);
      void this.helperStart.then((result) => {
        if (!result.ok && !this.stopped) {
          this.options.onError({
            diagnostic: result.diagnostic,
            message: result.error ?? "Native system audio helper failed.",
          });
        }
      });
    }, this.startupNoSignalMs());
  }

  private clearStartupSignalTimer(): void {
    if (this.startupSignalTimer) {
      clearTimeout(this.startupSignalTimer);
      this.startupSignalTimer = null;
    }
  }

  private maxStartupRestarts(): number {
    return this.options.maxStartupRestarts ?? defaultMaxStartupRestarts;
  }

  private startupNoSignalMs(): number {
    return this.options.startupNoSignalMs ?? defaultStartupNoSignalMs;
  }
}

function parseSystemAudioHelperMessage(
  line: string,
): SystemAudioHelperMessage | null {
  try {
    const parsed = JSON.parse(line) as Partial<SystemAudioHelperMessage>;

    if (
      parsed.type === "ready" ||
      parsed.type === "frame" ||
      parsed.type === "error"
    ) {
      return parsed as SystemAudioHelperMessage;
    }
  } catch {
    return null;
  }

  return null;
}

function toSystemAudioFrame(
  message: Extract<SystemAudioHelperMessage, { type: "frame" }>,
): SystemAudioFrame {
  return {
    energy: clamp01(message.energy),
    bands: {
      low: clamp01(message.bands?.low),
      mid: clamp01(message.bands?.mid),
      high: clamp01(message.bands?.high),
    },
  };
}

function clamp01(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : 0;
}
