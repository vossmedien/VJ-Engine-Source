import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("output memory soak input policy", () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "..", "scripts", "output-memory-soak.mjs"),
    "utf8",
  );
  const optionsSource = fs.readFileSync(
    path.resolve(__dirname, "..", "scripts", "output-memory-soak-options.mjs"),
    "utf8",
  );

  it("runs with microphone input and Spotify Desktop disabled", () => {
    expect(source).toContain('VJ_ENGINE_SPOTIFY_DESKTOP: "0"');
    expect(
      source.indexOf("microphone = await waitForMicrophone(appPort, token)"),
    ).toBeLessThan(source.indexOf("await waitForOutputOpen(appPort, token)"));
    expect(source.indexOf('command: "close-output"')).toBeLessThan(
      source.indexOf('command: "stop-beatclock"'),
    );
  });

  it("requires microphone startup and shutdown in the final report", () => {
    expect(source).toContain('report.microphone?.mode !== "live"');
    expect(source).toContain('report.stopped?.mode !== "idle"');
    expect(source).toContain("report.spotifyDesktopEnabled !== false");
    expect(source).toContain('state.mode === "idle"');
    expect(source).toContain('command: "start-live"');
  });

  it("starts the long-task probe only after output warm-up", () => {
    expect(source.indexOf("await delay(args.openSettleMs)")).toBeLessThan(
      source.indexOf("controlDebugger = await startControlLongTaskProbe"),
    );
    expect(source).toContain("rendererLongTasks = await readLongTaskProbe");
    expect(source).toContain("if (controlDebugger && !rendererLongTasks)");
    expect(source).toContain("rendererResponsivenessLimitMs");
    expect(source).toContain("eventLoopDelay.sampleCount < 1");
  });

  it("fails closed on measured control-surface React commit budgets", () => {
    expect(source).toContain("evaluateControlReactCommitGate(");
    expect(source).toContain(
      "report.performance.controlReactCommits?.passed !== true",
    );
  });

  it("fails closed on memory slope and post-cleanup recovery", () => {
    expect(source).toContain("evaluateOutputMemoryStability(");
    expect(source).toContain("report.memory.stability?.passed !== true");
    expect(
      source.indexOf("await waitForOutputClosed(appPort, token)"),
    ).toBeLessThan(
      source.indexOf("const cleanupSample = await sampleOutputProcess"),
    );
    expect(
      source.indexOf(
        "const stopped = await waitForBeatClockStop(appPort, token)",
      ),
    ).toBeLessThan(
      source.indexOf("const cleanupSample = await sampleOutputProcess"),
    );
  });

  it("requires measured command acknowledgement and remote transport evidence", () => {
    expect(source).toContain(
      "commandAck.local = await measureLocalCommandAcks",
    );
    expect(source).toContain("measureRemoteCommandAcks({");
    expect(source).toContain(
      "const commandAckTimeoutMs = args.allowBusyDiagnostic ? 30_000 : 2_000",
    );
    expect(source).toContain(
      "report.performance.commandAck?.local?.passed !== true",
    );
    expect(source).toContain(
      "report.performance.commandAck?.remote?.passed !== true",
    );
    expect(source).toContain(
      "report.performance.remoteTransport?.passed !== true",
    );
  });

  it("enforces measured steady, transition, drop and stall budgets", () => {
    expect(source).toContain("steadyStateCfrSkipRateLimit");
    expect(source).toContain("transitionCfrSkipRateLimit");
    expect(source).toContain("playbackStallLimitMs");
    expect(source).toContain("sourceCadenceToleranceRatio");
    expect(source).toContain("invalidVideoOutputPtsGapSampleCount >");
    expect(source).toContain("invalidProxyCfrContractSampleCount >");
    expect(source).toContain("steadyVideoOutputCfrSkipRatio >");
    expect(source).toContain("transitionVideoOutputCfrSkipRatio >");
    expect(source).toContain("unexpectedVideoOutputPtsGapSemantics");
    expect(source).toContain("maximumPlaybackDeficitMs >");
    expect(source).toContain("unknownSourceFrameRateSampleCount > 0");
    expect(source).toContain("unmeasuredSourceCadenceSampleCount >");
    expect(source).toContain("nativeCadence.transitionSampleCount < 1");
    expect(source).toContain("nativeCadence.steadySampleCount < 1");
    expect(source).toContain("performance.coverage?.passed !== true");
  });

  it("requires native cadence when clips remain visible for a full sample window", () => {
    expect(source).toContain("cadenceRequired: args.holdMs >= 3_000");
    expect(source).toContain(
      "report.cadenceRequired &&\n      report.performance.nativeCadence.sampleCount < 1",
    );
    expect(source).not.toContain(
      "report.performance.nativeCadence.minimumFps < 29",
    );
  });

  it("aborts sustained overload and never accepts any busy/override evidence", () => {
    expect(source).toContain("consecutiveRuntimeBusy >= 3");
    expect(source).toContain("runtimeCapacity.foreignBusy");
    expect(source).toContain("readRuntimeCpuCapacity(");
    expect(source).toContain("live_smoke_runtime_system_busy");
    expect(source).toContain("strictOutputSoakCapacityPassed(");
    expect(source).toContain("output_soak_requires_clean_host");
    expect(source).toContain("busySampleCount:");
    expect(source).toContain("overriddenSampleCount:");
    expect(source).toContain("acceptedAsReleaseGate: false");
    expect(source).toContain('mode: "user-authorized-busy-host"');
    expect(source).not.toContain(
      'abortReason ||= error instanceof Error ? error.message : String(error);\n    killProcessTree(child.pid, "SIGTERM")',
    );
  });

  it("allows an explicit busy diagnostic without weakening the release gate", () => {
    expect(optionsSource).toContain('arg === "--allow-busy-diagnostic"');
    expect(optionsSource).toContain(
      "Run under load as rejected diagnostics only.",
    );
    expect(source).toContain("args.allowBusyDiagnostic");
    expect(source).toContain(
      "assertStrictInitialCapacity(hostCapacity, args.allowBusyDiagnostic)",
    );
    expect(source).toContain("strictOutputSoakCapacityPassed(");
    expect(source).toContain("diagnosticSetupCommand(");
    expect(source).toContain("fetchJsonWithRetry(");
    expect(source).toContain("waitForControlRendererReady(");
    expect(source).toContain("waitForBeatClockPresence(");
    expect(source).toContain('stage = "scheduler-switches"');
    expect(source).toContain('stage = "scheduler-control"');
    expect(source).toContain(
      '{ command: "set-autoplay-enabled", enabled: false }',
    );
    expect(source).toContain("idempotencyKey: `${token}-switch-${index + 1}`");
    expect(source).toContain("retryMs: diagnosticRetryMs()");
    expect(source).toContain("baselineSwitchCount + 1");
    expect(source).toContain("nextControlledSwitchBeat(");
    expect(source).toContain("runtimeSwitchCount(commandResult.state)");
    expect(source).toContain("observedSwitchCount !== expectedSwitchCount");
    expect(source).toContain(
      "async function command(port, token, payload, options = {})",
    );
    expect(source).toContain("Math.min(30_000, args.startupTimeoutMs)");
    expect(source).toContain("executionCompleted: true");
    expect(source).toContain("observationChecksPassed");
    expect(source).toContain(
      "requireStrictCapacity: !args.allowBusyDiagnostic",
    );
    expect(source).toContain("AbortSignal.timeout(attemptTimeoutMs)");
    expect(source).toContain("await delayWithAbort(");
    expect(source).toContain('error?.name !== "RemoteTransportError"');
    expect(source).toContain("waitForRemoteState(");
    expect(source).toContain(
      "fixtureTimeoutMs: args.allowBusyDiagnostic ? args.startupTimeoutMs : 30_000",
    );
    expect(source).toContain("const fixtureReport = {");
  });

  it("can wait for idle capacity inside the soak process without an override", () => {
    expect(source).toContain("args.capacityWaitMs > 0");
    expect(source).toContain(
      "await waitForLiveSmokeCapacity({ timeoutMs: args.capacityWaitMs })",
    );
    expect(optionsSource).toContain('arg === "--capacity-wait-ms"');
    expect(source).not.toMatch(
      /process\.env\.VJ_ENGINE_ALLOW_BUSY_LIVE_SMOKE\s*=(?!=)/u,
    );
  });

  it("uses a long real transition for both release-duration soaks", () => {
    const packageJson = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "..", "package.json"), "utf8"),
    ) as { scripts: Record<string, string> };
    for (const name of ["soak:output-30m", "soak:output-60m"]) {
      expect(packageJson.scripts[name]).toContain("--transition-ms 4000");
      expect(packageJson.scripts[name]).toContain("--preflight-only");
    }
    expect(source).toContain("crossfadeMs: options.transitionMs");
    expect(optionsSource).toContain('arg === "--transition-ms"');
    expect(optionsSource).toContain('arg === "--preflight-only"');
  });
});
