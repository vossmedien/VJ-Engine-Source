import AVFoundation
import Foundation
import ShazamKit

final class RecognitionDelegate: NSObject, SHSessionDelegate {
    private let stopAfterFirstMatch: Bool
    private var didMatch = false

    init(stopAfterFirstMatch: Bool) {
        self.stopAfterFirstMatch = stopAfterFirstMatch
    }

    func session(_ session: SHSession, didFind match: SHMatch) {
        guard let item = match.mediaItems.first else {
            JsonLine.emit(["type": "no-match"])
            return
        }

        didMatch = true
        JsonLine.emit(
            [
                "type": "match",
                "appleMusicID": item.appleMusicID ?? "",
                "artist": item.artist ?? "",
                "frequencySkew": item.frequencySkew,
                "genres": item.genres,
                "matchOffsetSeconds": item.matchOffset,
                "predictedOffsetSeconds": item.predictedCurrentMatchOffset,
                "shazamID": item.shazamID ?? "",
                "subtitle": item.subtitle ?? "",
                "title": item.title ?? "",
                "webURL": item.webURL?.absoluteString ?? "",
            ].merging(confidencePayload(for: item)) { value, _ in value }
        )

        if stopAfterFirstMatch {
            Foundation.exit(0)
        }
    }

    func session(
        _ session: SHSession,
        didNotFindMatchFor signature: SHSignature,
        error: Error?
    ) {
        if didMatch {
            return
        }

        JsonLine.emit(
            [
                "type": "no-match",
                "error": error?.localizedDescription ?? "",
            ]
        )
    }

    private func confidencePayload(for item: SHMatchedMediaItem) -> [String: Any] {
        if #available(macOS 15.4, *) {
            return ["confidence": item.confidence]
        }

        return [:]
    }
}

final class RecognitionController {
    private let delegate: RecognitionDelegate
    private let engine = AVAudioEngine()
    private let session = SHSession()

    init(stopAfterFirstMatch: Bool) {
        delegate = RecognitionDelegate(stopAfterFirstMatch: stopAfterFirstMatch)
        session.delegate = delegate
    }

    func start() throws {
        let inputNode = engine.inputNode
        let format = inputNode.outputFormat(forBus: 0)

        inputNode.installTap(
            onBus: 0,
            bufferSize: 2048,
            format: format
        ) { [session] buffer, audioTime in
            session.matchStreamingBuffer(buffer, at: audioTime)
        }

        try engine.start()
        JsonLine.emit(
            [
                "type": "ready",
                "channels": format.channelCount,
                "sampleRate": format.sampleRate,
            ]
        )
    }

    func stop() {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
    }
}

enum JsonLine {
    static func emit(_ payload: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(payload),
            let data = try? JSONSerialization.data(withJSONObject: payload),
            let line = String(data: data, encoding: .utf8)
        else {
            print("{\"type\":\"error\",\"message\":\"json_encode_failed\"}")
            fflush(stdout)
            return
        }

        print(line)
        fflush(stdout)
    }
}

@main
enum ShazamKitHelper {
    static func main() {
        let options = HelperOptions(arguments: CommandLine.arguments)

        if options.statusOnly {
            JsonLine.emit(statusPayload())
            return
        }

        guard requestAudioAccess() else {
            JsonLine.emit(
                [
                    "type": "error",
                    "message": "microphone_permission_denied",
                ]
            )
            Foundation.exit(2)
        }

        let controller = RecognitionController(
            stopAfterFirstMatch: options.stopAfterFirstMatch
        )

        do {
            try controller.start()
            RunLoop.current.run(
                until: Date(timeIntervalSinceNow: options.durationSeconds)
            )
            controller.stop()
            JsonLine.emit(["type": "stopped"])
        } catch {
            JsonLine.emit(
                [
                    "type": "error",
                    "message": error.localizedDescription,
                ]
            )
            Foundation.exit(1)
        }
    }

    private static func requestAudioAccess() -> Bool {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized:
            return true
        case .notDetermined:
            let semaphore = DispatchSemaphore(value: 0)
            var granted = false
            AVCaptureDevice.requestAccess(for: .audio) { isGranted in
                granted = isGranted
                semaphore.signal()
            }
            _ = semaphore.wait(timeout: .now() + 30)
            return granted
        default:
            return false
        }
    }

    private static func statusPayload() -> [String: Any] {
        [
            "type": "status",
            "available": true,
            "authorizationStatus": audioAuthorizationStatus(),
        ]
    }

    private static func audioAuthorizationStatus() -> String {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized:
            return "authorized"
        case .denied:
            return "denied"
        case .notDetermined:
            return "not_determined"
        case .restricted:
            return "restricted"
        @unknown default:
            return "unknown"
        }
    }
}

struct HelperOptions {
    let durationSeconds: TimeInterval
    let statusOnly: Bool
    let stopAfterFirstMatch: Bool

    init(arguments: [String]) {
        statusOnly = arguments.contains("--status")
        stopAfterFirstMatch = arguments.contains("--once")
        durationSeconds = HelperOptions.duration(from: arguments) ?? 1800
    }

    private static func duration(from arguments: [String]) -> TimeInterval? {
        guard let index = arguments.firstIndex(of: "--duration"),
            arguments.indices.contains(index + 1),
            let value = TimeInterval(arguments[index + 1]),
            value > 0
        else {
            return nil
        }

        return value
    }
}
