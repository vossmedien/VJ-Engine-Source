import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("native output helper performance policy", () => {
  it("keeps frame readback out of the production playback path", () => {
    const source = fs.readFileSync(
      path.resolve(
        __dirname,
        "..",
        "native",
        "native-output-helper",
        "NativeOutputHelper.swift",
      ),
      "utf8",
    );

    expect(source).toContain("AVPlayerItemVideoOutput");
    expect(source).toContain("VJ_ENGINE_NATIVE_FRAME_PROBE");
    expect(source).toContain("VJ_ENGINE_DISABLE_OUTPUT_CLOSE_SHORTCUTS");
    expect(source).toContain("VJ_ENGINE_NATIVE_VISIBLE_PROOF");
    expect(source).toContain(
      "if event.keyCode == 53, !outputCloseShortcutsDisabled",
    );
    expect(source).toContain("copyPixelBuffer");
    expect(source).not.toContain("CVPixelBufferLockBaseAddress");
    expect(source).not.toContain("CVPixelBufferGetBaseAddress");
    expect(source).not.toContain("delta < 0.5");
    expect(source).toContain("display-link-callback-cadence");
    expect(source).toContain("display-link-with-test-video-output-pts-probe");
    expect(source).toContain("cfr-source-pts-acquisition-gaps-at-display-link");
    expect(source).toContain("link.targetTimestamp");
    expect(source).toContain("sourceFrameSteps - 1");
    expect(source).toContain("videoOutputFrameIntervalCount > 0");
    expect(source).toContain("videoOutputPtsIntervalsMeasured");
    expect(source).toContain("videoOutputCfrFramesSkipped");
    expect(source).toContain('currentSpec.sourceFrameRateMode == "cfr"');
    expect(source).toContain("currentSpec.proxySha256.count == 64");
    expect(source).toContain(
      '"sourceFrameRateMode": currentSpec?.sourceFrameRateMode',
    );
    expect(source).toContain('"proxySha256": currentSpec?.proxySha256');
    expect(source).toContain('"unverified-played-proxy-cfr"');
    expect(source).toContain("&& verifiedCfrContract");
    expect(source).not.toContain('"droppedFrames"');
    expect(source).toContain("networkAccessLogDroppedFrames");
    expect(source).toContain(
      '"sourceFrameRate": currentSpec?.sourceFrameRate ?? 0',
    );
    expect(source).toContain(
      "abs(currentSpec.sourceFrameRate - spec.sourceFrameRate) < 0.001",
    );
    expect(source).toContain("wallDelta * 1.25");
    expect(source).toContain('transitioning ? "transition" : "steady"');
    expect(source).toContain('self.emitDecoderState("settled")');
    const setCadencePhase = source.match(
      /func setCadencePhase\(_ phase: String\) \{([\s\S]*?)\n {4}\}/,
    )?.[1];
    expect(setCadencePhase).toBeDefined();
    expect(setCadencePhase).toContain(
      "guard cadencePhase != phase else { return }",
    );
    expect(setCadencePhase).toContain('if cadencePhase == "transition"');
    expect(setCadencePhase).toContain("phaseComplete: true");
    expect(setCadencePhase).toContain("minimumElapsedSeconds: 0");
    expect(setCadencePhase).toContain("cadencePhase = phase");
    expect(setCadencePhase).toContain("displayCallbackCount = 0");
    expect(setCadencePhase).toContain("decodedFrameAvailabilityCount = 0");
    expect(setCadencePhase).toContain("lastVideoOutputDisplayTime = .nan");
    expect(setCadencePhase).toContain("videoOutputFrameIntervalCount = 0");
    expect(setCadencePhase).toContain("statsStartedAt = phaseChangedAt");
    expect(source).toContain('"decoderPhase": cadencePhase');
    expect(source).toContain('"phaseComplete": phaseComplete');
    expect(source).toContain("deckA.setCadencePhase(cadencePhase)");
    expect(source).toContain("deckB.setCadencePhase(cadencePhase)");
    expect(source).toContain("self.deckA.setCadencePhase(cadencePhase)");
    expect(source).toContain("self.deckB.setCadencePhase(cadencePhase)");

    const seekToStart = source.match(
      /private func seekToStart\(\) \{([\s\S]*?)\n {4}\}/,
    )?.[1];
    expect(seekToStart).toBeDefined();
    expect(seekToStart).toContain("loopBoundaryPending = true");
    expect(seekToStart).not.toContain("lastVideoOutputDisplayTime = .nan");
    expect(source).toContain("private var loopBoundaryPending = false");
    expect(source).toContain("let wrappedDelta = max(");
    expect(source).toContain(
      "currentSpec.endSeconds - lastVideoOutputDisplayTime",
    );
    expect(source).toContain("displayTime - currentSpec.startSeconds");
    expect(source).toContain("if loopBoundaryPending {");
    expect(source).toContain("loopBoundaryPending = false");
    expect(source).toContain("recordVideoOutputDelta(");
    expect(source).toContain("maximum: 60");

    expect(source).toContain('commandType == "raise"');
    expect(source).toContain("guard visibleProofRaiseEnabled, let window else");
    expect(source).toContain('"event": "raise-rejected"');
    expect(source).toContain("window.orderFrontRegardless()");
    expect(source).toContain("NSApp.activate(ignoringOtherApps: true)");
    expect(source).toContain('"event": "raised"');
    expect(source).toContain(
      '"ownerPid": ProcessInfo.processInfo.processIdentifier',
    );
    expect(source).toContain('"requestId": requestId');
    expect(source).toContain('"windowName": outputTitle');
    expect(source).toContain('"windowNumber": window.windowNumber');
    expect(source).toContain("window.level = .normal");

    const settlePhaseIndex = source.indexOf(
      'let cadencePhase = settlesTransition ? "settled" : "steady"',
    );
    const settleFlushIndex = source.indexOf(
      "self.deckA.setCadencePhase(cadencePhase)",
      settlePhaseIndex,
    );
    const settleConfigureIndex = source.indexOf(
      "self.configureDecks(",
      settlePhaseIndex,
    );
    expect(settlePhaseIndex).toBeGreaterThan(-1);
    expect(settleFlushIndex).toBeGreaterThan(settlePhaseIndex);
    expect(settleConfigureIndex).toBeGreaterThan(settleFlushIndex);
  });
});
