import AppKit
import AVFoundation
import CoreMedia
import QuartzCore

private let outputTitle = "VJ Engine Native Output"
private let decodedFrameProbeEnabled =
    ProcessInfo.processInfo.environment["VJ_ENGINE_NATIVE_FRAME_PROBE"] == "1"
private let outputCloseShortcutsDisabled =
    ProcessInfo.processInfo.environment["VJ_ENGINE_DISABLE_OUTPUT_CLOSE_SHORTCUTS"] == "1"
private let visibleProofRaiseEnabled =
    ProcessInfo.processInfo.environment["VJ_ENGINE_NATIVE_VISIBLE_PROOF"] == "1"

private struct LayerSpec {
    let path: String
    let proxySha256: String
    let sourceFrameRate: Double
    let sourceFrameRateMode: String
    let startSeconds: Double
    let endSeconds: Double
}

private final class NativeOutputWindow: NSWindow {
    override var canBecomeKey: Bool { true }

    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53, !outputCloseShortcutsDisabled {
            emit(["event": "close-request"])
            NSApp.terminate(nil)
            return
        }

        super.keyDown(with: event)
    }
}

private final class VideoDeck {
    let key: String
    let player = AVPlayer()
    let playerLayer: AVPlayerLayer

    private var currentSpec: LayerSpec?
    private var cadencePhase = "unknown"
    private var displayCallbackCount = 0
    private var decodedFrameAvailabilityCount = 0
    private var lastNetworkAccessLogDroppedFrameCount = 0
    private var lastSampledPlayerTime = Double.nan
    private var lastSampledWallTime = Double.nan
    private var lastVideoOutputDisplayTime = Double.nan
    private var mediaTimeAdvance = 0.0
    private var loopObserver: Any?
    private var loopBoundaryPending = false
    private var stallCount = 0
    private var stallObserver: NSObjectProtocol?
    private var videoOutput: AVPlayerItemVideoOutput?
    private var videoOutputFrameIntervalCount = 0
    private var videoOutputCfrFramesSkipped = 0
    private var statsStartedAt = CACurrentMediaTime()
    private var wantsPlayback = false

    var isConfigured: Bool { player.currentItem != nil }

    init(key: String) {
        self.key = key
        player.isMuted = true
        player.actionAtItemEnd = .none
        player.automaticallyWaitsToMinimizeStalling = false
        playerLayer = AVPlayerLayer(player: player)
        playerLayer.backgroundColor = NSColor.black.cgColor
        playerLayer.videoGravity = .resizeAspectFill
    }

    deinit {
        if let loopObserver {
            player.removeTimeObserver(loopObserver)
        }
        if let stallObserver {
            NotificationCenter.default.removeObserver(stallObserver)
        }
    }

    func configure(
        _ spec: LayerSpec?,
        preparedPath: String?,
        preparedAsset: AVURLAsset?
    ) {
        guard let spec else {
            releaseDecoder()
            return
        }

        if let currentSpec,
           currentSpec.path == spec.path,
           currentSpec.proxySha256 == spec.proxySha256,
           abs(currentSpec.sourceFrameRate - spec.sourceFrameRate) < 0.001,
           currentSpec.sourceFrameRateMode == spec.sourceFrameRateMode,
           abs(currentSpec.startSeconds - spec.startSeconds) < 0.001,
           abs(currentSpec.endSeconds - spec.endSeconds) < 0.001 {
            return
        }

        if let loopObserver {
            player.removeTimeObserver(loopObserver)
            self.loopObserver = nil
        }
        if let stallObserver {
            NotificationCenter.default.removeObserver(stallObserver)
            self.stallObserver = nil
        }
        if let videoOutput, let item = player.currentItem {
            item.remove(videoOutput)
        }
        videoOutput = nil

        currentSpec = spec
        displayCallbackCount = 0
        decodedFrameAvailabilityCount = 0
        lastNetworkAccessLogDroppedFrameCount = 0
        lastSampledPlayerTime = .nan
        lastSampledWallTime = .nan
        lastVideoOutputDisplayTime = .nan
        loopBoundaryPending = false
        mediaTimeAdvance = 0
        stallCount = 0
        videoOutputFrameIntervalCount = 0
        videoOutputCfrFramesSkipped = 0
        statsStartedAt = CACurrentMediaTime()

        let item: AVPlayerItem
        if preparedPath == spec.path, let preparedAsset {
            item = AVPlayerItem(asset: preparedAsset)
        } else {
            item = AVPlayerItem(url: URL(fileURLWithPath: spec.path))
        }
        item.preferredForwardBufferDuration = 2
        if decodedFrameProbeEnabled {
            let output = AVPlayerItemVideoOutput(pixelBufferAttributes: nil)
            item.add(output)
            videoOutput = output
        } else {
            videoOutput = nil
        }
        stallObserver = NotificationCenter.default.addObserver(
            forName: AVPlayerItem.playbackStalledNotification,
            object: item,
            queue: .main
        ) { [weak self] _ in
            self?.stallCount += 1
        }
        player.replaceCurrentItem(with: item)
        seekToStart()

        loopObserver = player.addPeriodicTimeObserver(
            forInterval: CMTime(seconds: 1.0 / 30.0, preferredTimescale: 600),
            queue: .main
        ) { [weak self] time in
            guard let self, let current = self.currentSpec else { return }
            if time.seconds >= current.endSeconds - 0.002 {
                self.seekToStart()
            }
        }

        if wantsPlayback {
            player.playImmediately(atRate: 1)
        }
    }

    func setPlaying(_ playing: Bool) {
        if playing && !wantsPlayback {
            displayCallbackCount = 0
            decodedFrameAvailabilityCount = 0
            mediaTimeAdvance = 0
            lastSampledPlayerTime = .nan
            lastSampledWallTime = .nan
            lastVideoOutputDisplayTime = .nan
            loopBoundaryPending = false
            videoOutputFrameIntervalCount = 0
            videoOutputCfrFramesSkipped = 0
            statsStartedAt = CACurrentMediaTime()
        }
        wantsPlayback = playing
        guard currentSpec != nil else { return }

        if playing {
            player.playImmediately(atRate: 1)
        } else {
            player.pause()
        }
    }

    func sampleFrame(hostTime: CFTimeInterval) {
        guard player.rate > 0, currentSpec != nil else {
            lastSampledPlayerTime = .nan
            lastSampledWallTime = .nan
            lastVideoOutputDisplayTime = .nan
            loopBoundaryPending = false
            return
        }

        let sampledAt = hostTime
        let current = player.currentTime().seconds
        if current.isFinite,
           lastSampledPlayerTime.isFinite,
           lastSampledWallTime.isFinite {
            let delta = current - lastSampledPlayerTime
            let wallDelta = sampledAt - lastSampledWallTime
            if delta >= 0, wallDelta >= 0 {
                mediaTimeAdvance += min(delta, wallDelta * 1.25)
            }
        }
        lastSampledPlayerTime = current
        lastSampledWallTime = sampledAt
        displayCallbackCount += 1
        if let videoOutput {
            let itemTime = videoOutput.itemTime(forHostTime: sampledAt)
            if videoOutput.hasNewPixelBuffer(forItemTime: itemTime) {
                var displayTime = CMTime.invalid
                // Test-only probe: acquire the decoded buffer reference to advance
                // AVPlayerItemVideoOutput, but never lock or read pixel contents.
                if videoOutput.copyPixelBuffer(
                    forItemTime: itemTime,
                    itemTimeForDisplay: &displayTime
                ) != nil {
                    decodedFrameAvailabilityCount += 1
                    recordVideoOutputDisplayTime(displayTime.seconds)
                }
            }
        }
    }

    func setCadencePhase(_ phase: String) {
        guard cadencePhase != phase else { return }
        let phaseChangedAt = CACurrentMediaTime()
        if cadencePhase == "transition" {
            emitStats(
                now: phaseChangedAt,
                phaseComplete: true,
                minimumElapsedSeconds: 0
            )
        }
        cadencePhase = phase
        displayCallbackCount = 0
        decodedFrameAvailabilityCount = 0
        lastSampledPlayerTime = .nan
        lastSampledWallTime = .nan
        lastVideoOutputDisplayTime = .nan
        loopBoundaryPending = false
        mediaTimeAdvance = 0
        stallCount = 0
        videoOutputFrameIntervalCount = 0
        videoOutputCfrFramesSkipped = 0
        statsStartedAt = phaseChangedAt
    }

    func emitStats(
        now: CFTimeInterval,
        phaseComplete: Bool = false,
        minimumElapsedSeconds: Double = 2.8
    ) {
        let elapsed = now - statsStartedAt
        guard
            elapsed.isFinite,
            elapsed > 0,
            elapsed >= minimumElapsedSeconds,
            phaseComplete || displayCallbackCount > 0
        else { return }

        let currentTime = player.currentTime().seconds
        let accessEvent = player.currentItem?.accessLog()?.events.last
        let totalNetworkAccessLogDroppedFrames = accessEvent?.numberOfDroppedVideoFrames ?? -1
        let networkAccessLogDroppedFrames = totalNetworkAccessLogDroppedFrames >= 0
            ? max(
                0,
                totalNetworkAccessLogDroppedFrames
                    - lastNetworkAccessLogDroppedFrameCount
            )
            : -1
        let stalls = stallCount
        let verifiedCfrContract = hasVerifiedCfrContract
        if totalNetworkAccessLogDroppedFrames >= 0 {
            lastNetworkAccessLogDroppedFrameCount = totalNetworkAccessLogDroppedFrames
        }
        stallCount = 0
        emit([
            "currentTime": currentTime.isFinite ? currentTime : 0,
            "decodedFrameAvailabilityFps": decodedFrameProbeEnabled
                ? rounded(Double(decodedFrameAvailabilityCount) / elapsed)
                : -1,
            "decodedFramesAvailable": decodedFrameProbeEnabled
                ? decodedFrameAvailabilityCount
                : -1,
            "displayCallbackFps": rounded(Double(displayCallbackCount) / elapsed),
            "displayCallbacks": displayCallbackCount,
            "decoderPhase": cadencePhase,
            "elapsedSeconds": rounded(elapsed),
            "event": "cadence",
            "fps": rounded(Double(displayCallbackCount) / elapsed),
            "fpsSemantics": "display-callback-cadence",
            "frameProbeEnabled": decodedFrameProbeEnabled,
            "frames": displayCallbackCount,
            "layer": key,
            "measurement": decodedFrameProbeEnabled
                ? "display-link-with-test-video-output-pts-probe"
                : "display-link-callback-cadence",
            "mediaTimeAdvanceSeconds": rounded(mediaTimeAdvance),
            "networkAccessLogDroppedFrames": networkAccessLogDroppedFrames,
            "networkAccessLogDroppedFramesMeasured":
                totalNetworkAccessLogDroppedFrames >= 0,
            "playbackProgressRatio": rounded(mediaTimeAdvance / elapsed),
            "playing": player.rate > 0,
            "phaseComplete": phaseComplete,
            "proxySha256": currentSpec?.proxySha256 ?? "",
            "stalls": stalls,
            "sourceFrameRate": currentSpec?.sourceFrameRate ?? 0,
            "sourceFrameRateMode": currentSpec?.sourceFrameRateMode ?? "unverified",
            "videoOutputPtsIntervalsMeasured": decodedFrameProbeEnabled
                ? videoOutputFrameIntervalCount
                : -1,
            "videoOutputPtsGapSemantics": decodedFrameProbeEnabled
                ? verifiedCfrContract
                    ? "cfr-source-pts-acquisition-gaps-at-display-link"
                    : "unverified-played-proxy-cfr"
                : "unavailable",
            "videoOutputPtsGapMeasurementValid": decodedFrameProbeEnabled
                && verifiedCfrContract
                && videoOutputFrameIntervalCount > 0,
            "videoOutputFramesAvailable": decodedFrameProbeEnabled
                ? decodedFrameAvailabilityCount
                : -1,
            "videoOutputCfrFramesSkipped": decodedFrameProbeEnabled
                ? videoOutputCfrFramesSkipped
                : -1,
        ])
        displayCallbackCount = 0
        decodedFrameAvailabilityCount = 0
        mediaTimeAdvance = 0
        videoOutputFrameIntervalCount = 0
        videoOutputCfrFramesSkipped = 0
        statsStartedAt = now
    }

    func releaseDecoder() {
        if let loopObserver {
            player.removeTimeObserver(loopObserver)
            self.loopObserver = nil
        }
        if let stallObserver {
            NotificationCenter.default.removeObserver(stallObserver)
            self.stallObserver = nil
        }
        currentSpec = nil
        cadencePhase = "unknown"
        wantsPlayback = false
        lastSampledPlayerTime = .nan
        lastSampledWallTime = .nan
        lastVideoOutputDisplayTime = .nan
        loopBoundaryPending = false
        videoOutputFrameIntervalCount = 0
        videoOutputCfrFramesSkipped = 0
        if let videoOutput, let item = player.currentItem {
            item.remove(videoOutput)
        }
        videoOutput = nil
        player.pause()
        player.replaceCurrentItem(with: nil)
    }

    private func seekToStart() {
        guard let currentSpec else { return }
        if lastVideoOutputDisplayTime.isFinite {
            loopBoundaryPending = true
        }
        let time = CMTime(seconds: currentSpec.startSeconds, preferredTimescale: 600)
        player.seek(to: time, toleranceBefore: .zero, toleranceAfter: .zero)
    }

    private func recordVideoOutputDisplayTime(_ displayTime: Double) {
        guard
            displayTime.isFinite,
            let currentSpec,
            hasVerifiedCfrContract,
            currentSpec.sourceFrameRate.isFinite,
            currentSpec.sourceFrameRate > 0
        else {
            lastVideoOutputDisplayTime = .nan
            return
        }

        if lastVideoOutputDisplayTime.isFinite {
            let delta = displayTime - lastVideoOutputDisplayTime
            if delta > 0 {
                recordVideoOutputDelta(
                    delta,
                    sourceFrameRate: currentSpec.sourceFrameRate
                )
            } else if delta < 0 {
                if loopBoundaryPending {
                    let wrappedDelta = max(
                        0,
                        currentSpec.endSeconds - lastVideoOutputDisplayTime
                    ) + max(0, displayTime - currentSpec.startSeconds)
                    recordVideoOutputDelta(
                        wrappedDelta,
                        sourceFrameRate: currentSpec.sourceFrameRate
                    )
                }
                loopBoundaryPending = false
            }
        }
        lastVideoOutputDisplayTime = displayTime
    }

    private func recordVideoOutputDelta(
        _ delta: Double,
        sourceFrameRate: Double
    ) {
        let sourceFrameSteps = Int((delta * sourceFrameRate).rounded())
        if sourceFrameSteps >= 1 {
            videoOutputFrameIntervalCount += 1
            videoOutputCfrFramesSkipped += max(0, sourceFrameSteps - 1)
        }
    }

    private var hasVerifiedCfrContract: Bool {
        guard let currentSpec else { return false }
        return currentSpec.sourceFrameRateMode == "cfr"
            && currentSpec.sourceFrameRate.isFinite
            && currentSpec.sourceFrameRate > 0
            && currentSpec.sourceFrameRate <= 60
            && currentSpec.proxySha256.count == 64
            && currentSpec.proxySha256.allSatisfy { character in
                character.isNumber || ("a"..."f").contains(String(character))
            }
    }
}

private final class NativeOutputController: NSObject, NSApplicationDelegate {
    private let deckA = VideoDeck(key: "A")
    private let deckB = VideoDeck(key: "B")
    private let blackoutLayer = CALayer()
    private var crossfade = 0.0
    private var displayLink: CADisplayLink?
    private var fallbackSampleTimer: Timer?
    private var pauseGeneration = 0
    private var transitionDeadline: DispatchTime?
    private var preparedAsset: AVURLAsset?
    private var preparedGeneration = 0
    private var preparedPath: String?
    private var layerA: LayerSpec?
    private var layerB: LayerSpec?
    private var statsTimer: Timer?
    private var window: NativeOutputWindow?

    func applicationDidFinishLaunching(_ notification: Notification) {
        guard let screen = selectedScreen() else {
            emit(["event": "error", "message": "No display is available."])
            NSApp.terminate(nil)
            return
        }

        let frame = outputFrame(for: screen)
        let window = NativeOutputWindow(
            contentRect: frame,
            styleMask: [.borderless],
            backing: .buffered,
            defer: false,
            screen: screen
        )
        window.backgroundColor = .black
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        window.hasShadow = false
        window.isMovable = false
        window.level = .normal
        window.title = outputTitle

        let content = NSView(frame: NSRect(origin: .zero, size: frame.size))
        content.autoresizingMask = [.width, .height]
        content.wantsLayer = true
        content.layer?.backgroundColor = NSColor.black.cgColor
        window.contentView = content

        for layer in [deckA.playerLayer, deckB.playerLayer, blackoutLayer] {
            layer.frame = content.bounds
            layer.autoresizingMask = [.layerWidthSizable, .layerHeightSizable]
            content.layer?.addSublayer(layer)
        }
        deckA.playerLayer.opacity = 1
        deckB.playerLayer.opacity = 0
        blackoutLayer.backgroundColor = NSColor.black.cgColor
        blackoutLayer.opacity = 0

        self.window = window
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        startCommandReader()
        startCadenceSampling()
        emit([
            "displayId": displayId(for: screen) ?? 0,
            "event": "ready",
            "height": Int(frame.height),
            "width": Int(frame.width),
        ])
    }

    func applicationWillTerminate(_ notification: Notification) {
        displayLink?.invalidate()
        fallbackSampleTimer?.invalidate()
        statsTimer?.invalidate()
        deckA.setPlaying(false)
        deckB.setPlaying(false)
        deckA.releaseDecoder()
        deckB.releaseDecoder()
    }

    private func apply(command: [String: Any]) {
        let commandType = command["type"] as? String
        guard commandType == "state" else {
            if commandType == "close" {
                NSApp.terminate(nil)
            } else if commandType == "prepare" {
                prepareMetadata(command["path"] as? String)
            } else if commandType == "raise" {
                let requestId = command["requestId"] ?? NSNull()
                guard visibleProofRaiseEnabled, let window else {
                    emit([
                        "event": "raise-rejected",
                        "requestId": requestId,
                    ])
                    return
                }
                window.orderFrontRegardless()
                NSApp.activate(ignoringOtherApps: true)
                emit([
                    "event": "raised",
                    "ownerPid": ProcessInfo.processInfo.processIdentifier,
                    "requestId": requestId,
                    "windowName": outputTitle,
                    "windowNumber": window.windowNumber,
                ])
            }
            return
        }

        let layers = command["layers"] as? [String: Any] ?? [:]
        layerA = layerSpec(layers["A"])
        layerB = layerSpec(layers["B"])
        let nextCrossfade = clamped(command["crossfade"] as? Double ?? 0)
        let transitionSeconds = max(
            0,
            min(8, (command["transitionMs"] as? Double ?? 0) / 1_000)
        )
        let playing = command["playing"] as? Bool ?? false
        let changedDeck = abs(nextCrossfade - crossfade) > 0.001
        let now = DispatchTime.now()
        // State snapshots keep arriving while a crossfade runs (beat clock,
        // controls). They must neither cut the fade short nor restart it.
        let transitionInFlight = playing && !changedDeck &&
            (transitionDeadline.map { $0 > now } ?? false)
        let transitioning =
            (playing && changedDeck && transitionSeconds > 0.01) || transitionInFlight

        configureDecks(
            includeA: transitioning || nextCrossfade < 0.999,
            includeB: transitioning || nextCrossfade > 0.001
        )
        let cadencePhase = transitioning ? "transition" : "steady"
        deckA.setCadencePhase(cadencePhase)
        deckB.setCadencePhase(cadencePhase)
        emitDecoderState(cadencePhase)

        if transitioning {
            deckA.setPlaying(true)
            deckB.setPlaying(true)
        }

        if !transitionInFlight {
            animateOpacity(deckA.playerLayer, to: Float(1 - nextCrossfade), duration: transitionSeconds)
            animateOpacity(deckB.playerLayer, to: Float(nextCrossfade), duration: transitionSeconds)
        }
        animateOpacity(
            blackoutLayer,
            to: (command["blackout"] as? Bool ?? false) ? 1 : 0,
            duration: min(0.15, transitionSeconds)
        )

        crossfade = nextCrossfade
        pauseGeneration += 1
        let generation = pauseGeneration
        if changedDeck {
            transitionDeadline = transitioning ? now + transitionSeconds : nil
        } else if !transitionInFlight {
            transitionDeadline = nil
        }
        let settleDelay: Double
        if transitionInFlight, let deadline = transitionDeadline {
            settleDelay = Double(deadline.uptimeNanoseconds - now.uptimeNanoseconds) / 1e9 + 0.08
        } else {
            settleDelay = changedDeck ? transitionSeconds + 0.08 : 0
        }
        let settlesTransition = changedDeck || transitionInFlight
        DispatchQueue.main.asyncAfter(deadline: .now() + settleDelay) { [weak self] in
            guard let self, self.pauseGeneration == generation else { return }
            self.transitionDeadline = nil
            let cadencePhase = settlesTransition ? "settled" : "steady"
            self.deckA.setCadencePhase(cadencePhase)
            self.deckB.setCadencePhase(cadencePhase)
            self.configureDecks(
                includeA: self.crossfade < 0.999,
                includeB: self.crossfade > 0.001
            )
            self.deckA.setPlaying(playing && self.crossfade < 0.999)
            self.deckB.setPlaying(playing && self.crossfade > 0.001)
            self.emitDecoderState("settled")
        }
    }

    private func configureDecks(includeA: Bool, includeB: Bool) {
        deckA.configure(
            includeA ? layerA : nil,
            preparedPath: preparedPath,
            preparedAsset: preparedAsset
        )
        deckB.configure(
            includeB ? layerB : nil,
            preparedPath: preparedPath,
            preparedAsset: preparedAsset
        )
    }

    private func emitDecoderState(_ phase: String) {
        emit([
            "count": [deckA, deckB].filter(\.isConfigured).count,
            "event": "decoder-state",
            "phase": phase,
        ])
    }

    private func prepareMetadata(_ path: String?) {
        preparedGeneration += 1
        let generation = preparedGeneration
        guard let path, !path.isEmpty else {
            preparedPath = nil
            preparedAsset = nil
            emit(["event": "prepared", "path": ""])
            return
        }
        if preparedPath == path, preparedAsset != nil { return }

        let asset = AVURLAsset(url: URL(fileURLWithPath: path))
        preparedPath = path
        preparedAsset = asset
        Task { @MainActor [weak self] in
            do {
                _ = try await asset.load(.duration)
                _ = try await asset.load(.tracks)
                guard let self, self.preparedGeneration == generation else { return }
                emit([
                    "event": "prepared",
                    "message": "",
                    "path": path,
                ])
            } catch {
                guard let self, self.preparedGeneration == generation else { return }
                self.preparedAsset = nil
                self.preparedPath = nil
                emit([
                    "event": "prepare-error",
                    "message": error.localizedDescription,
                    "path": path,
                ])
            }
        }
    }

    private func startCommandReader() {
        DispatchQueue.global(qos: .userInteractive).async { [weak self] in
            while let line = readLine() {
                guard
                    let data = line.data(using: .utf8),
                    let command = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                else {
                    emit(["event": "error", "message": "Invalid JSON command."])
                    continue
                }

                DispatchQueue.main.async {
                    self?.apply(command: command)
                }
            }
        }
    }

    private func startCadenceSampling() {
        if #available(macOS 14.0, *), let window {
            let link = window.displayLink(
                target: self,
                selector: #selector(sampleDisplayFrame(_:))
            )
            link.preferredFrameRateRange = CAFrameRateRange(
                minimum: 30,
                maximum: 60,
                preferred: 60
            )
            link.add(to: .main, forMode: .common)
            displayLink = link
        } else {
            let timer = Timer(timeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
                self?.sampleFrames(hostTime: CACurrentMediaTime())
            }
            RunLoop.main.add(timer, forMode: .common)
            fallbackSampleTimer = timer
        }

        let stats = Timer(timeInterval: 3, repeats: true) { [weak self] _ in
            let now = CACurrentMediaTime()
            self?.deckA.emitStats(now: now)
            self?.deckB.emitStats(now: now)
        }
        RunLoop.main.add(stats, forMode: .common)
        statsTimer = stats
    }

    @objc private func sampleDisplayFrame(_ link: CADisplayLink) {
        sampleFrames(hostTime: link.targetTimestamp)
    }

    private func sampleFrames(hostTime: CFTimeInterval) {
        deckA.sampleFrame(hostTime: hostTime)
        deckB.sampleFrame(hostTime: hostTime)
    }

    private func selectedScreen() -> NSScreen? {
        let arguments = CommandLine.arguments
        guard
            let index = arguments.firstIndex(of: "--display-id"),
            arguments.indices.contains(index + 1),
            let requestedId = Int(arguments[index + 1])
        else {
            return NSScreen.main ?? NSScreen.screens.first
        }

        return NSScreen.screens.first(where: { displayId(for: $0) == requestedId })
            ?? NSScreen.main
            ?? NSScreen.screens.first
    }

    private func outputFrame(for screen: NSScreen) -> NSRect {
        if NSScreen.screens.count > 1 || CommandLine.arguments.contains("--fullscreen") {
            return screen.frame
        }

        let workArea = screen.visibleFrame
        let scale = max(1, screen.backingScaleFactor)
        let maxWidth = max(640, workArea.width - 80)
        let maxHeight = max(360, workArea.height - 80)
        var width = min(1_280, 1_920 / scale, maxWidth)
        var height = width * 9 / 16

        if height > maxHeight {
            height = maxHeight
            width = height * 16 / 9
        }

        return NSRect(
            x: workArea.midX - width / 2,
            y: workArea.midY - height / 2,
            width: width,
            height: height
        )
    }
}

private func layerSpec(_ value: Any?) -> LayerSpec? {
    guard
        let record = value as? [String: Any],
        let path = record["path"] as? String,
        !path.isEmpty
    else {
        return nil
    }

    let start = max(0, record["startSeconds"] as? Double ?? 0)
    let end = max(start + 0.25, record["endSeconds"] as? Double ?? start + 30)
    let proxySha256 = record["proxySha256"] as? String ?? ""
    let sourceFrameRate = max(0, min(60, record["sourceFrameRate"] as? Double ?? 0))
    let sourceFrameRateMode = record["sourceFrameRateMode"] as? String ?? "unverified"
    return LayerSpec(
        path: path,
        proxySha256: proxySha256,
        sourceFrameRate: sourceFrameRate,
        sourceFrameRateMode: sourceFrameRateMode,
        startSeconds: start,
        endSeconds: end
    )
}

private func animateOpacity(_ layer: CALayer, to opacity: Float, duration: Double) {
    let target = max(0, min(1, opacity))
    let current = layer.presentation()?.opacity ?? layer.opacity
    layer.removeAnimation(forKey: "vj-opacity")
    layer.opacity = target

    guard duration > 0.01, abs(current - target) > 0.001 else { return }
    let animation = CABasicAnimation(keyPath: "opacity")
    animation.fromValue = current
    animation.toValue = target
    animation.duration = duration
    animation.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
    layer.add(animation, forKey: "vj-opacity")
}

private func displayId(for screen: NSScreen) -> Int? {
    let key = NSDeviceDescriptionKey("NSScreenNumber")
    return (screen.deviceDescription[key] as? NSNumber)?.intValue
}

private func clamped(_ value: Double) -> Double {
    max(0, min(1, value))
}

private func rounded(_ value: Double) -> Double {
    (value * 1_000).rounded() / 1_000
}

private func emit(_ payload: [String: Any]) {
    guard
        JSONSerialization.isValidJSONObject(payload),
        let data = try? JSONSerialization.data(withJSONObject: payload),
        var line = String(data: data, encoding: .utf8)
    else {
        return
    }

    line.append("\n")
    FileHandle.standardOutput.write(Data(line.utf8))
}

@main
private struct NativeOutputMain {
    static func main() {
        let app = NSApplication.shared
        let controller = NativeOutputController()
        app.setActivationPolicy(.accessory)
        app.delegate = controller
        app.run()
        _ = controller
    }
}
