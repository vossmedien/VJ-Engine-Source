import CoreAudio
import CoreMedia
import Foundation
import ScreenCaptureKit

final class AudioProbe: NSObject, SCStreamOutput, SCStreamDelegate {
    private let lock = NSLock()
    private var buffers = 0
    private var screenBuffers = 0
    private var maxRms: Float = 0
    private var lastError: Error?

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        lock.lock()
        lastError = error
        lock.unlock()
        print("stream-error=\(error.localizedDescription)")
    }

    func stream(
        _ stream: SCStream,
        didOutputSampleBuffer sampleBuffer: CMSampleBuffer,
        of outputType: SCStreamOutputType
    ) {
        guard sampleBuffer.isValid else {
            return
        }

        guard outputType == .audio else {
            lock.lock()
            screenBuffers += 1
            lock.unlock()
            return
        }

        var audioBufferList = AudioBufferList(
            mNumberBuffers: 1,
            mBuffers: AudioBuffer()
        )
        var retainedBlockBuffer: CMBlockBuffer?
        let status = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
            sampleBuffer,
            bufferListSizeNeededOut: nil,
            bufferListOut: &audioBufferList,
            bufferListSize: MemoryLayout<AudioBufferList>.size,
            blockBufferAllocator: kCFAllocatorDefault,
            blockBufferMemoryAllocator: kCFAllocatorDefault,
            flags: UInt32(
                kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment
            ),
            blockBufferOut: &retainedBlockBuffer
        )
        guard status == noErr else {
            return
        }

        let rms = calculateRms(from: &audioBufferList)

        lock.lock()
        buffers += 1
        maxRms = max(maxRms, rms)
        lock.unlock()
    }

    func snapshot() -> (
        buffers: Int,
        screenBuffers: Int,
        maxRms: Float,
        error: String
    ) {
        lock.lock()
        defer { lock.unlock() }

        return (
            buffers: buffers,
            screenBuffers: screenBuffers,
            maxRms: maxRms,
            error: lastError?.localizedDescription ?? ""
        )
    }

    private func calculateRms(from audioBufferList: inout AudioBufferList) -> Float {
        var squaredSum: Float = 0
        var sampleCount = 0

        for audioBuffer in UnsafeMutableAudioBufferListPointer(&audioBufferList) {
            guard let data = audioBuffer.mData else {
                continue
            }

            let count = Int(audioBuffer.mDataByteSize) / MemoryLayout<Float>.size
            let samples = data.assumingMemoryBound(to: Float.self)

            for index in 0..<count {
                let value = samples[index]
                squaredSum += value * value
            }
            sampleCount += count
        }

        guard sampleCount > 0 else {
            return 0
        }

        return sqrt(squaredSum / Float(sampleCount))
    }
}

@main
struct SystemAudioProbe {
    static func main() async throws {
        let content = try await SCShareableContent.current
        guard let display = content.displays.first else {
            print("probe=no-display")
            return
        }

        let filter = SCContentFilter(
            display: display,
            excludingApplications: [],
            exceptingWindows: []
        )
        let configuration = SCStreamConfiguration()
        configuration.width = 2
        configuration.height = 2
        configuration.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        configuration.capturesAudio = true
        configuration.excludesCurrentProcessAudio = false
        configuration.sampleRate = 44100
        configuration.channelCount = 2

        let probe = AudioProbe()
        let stream = SCStream(
            filter: filter,
            configuration: configuration,
            delegate: probe
        )

        try stream.addStreamOutput(
            probe,
            type: .audio,
            sampleHandlerQueue: DispatchQueue(label: "system-audio-probe")
        )
        try stream.addStreamOutput(
            probe,
            type: .screen,
            sampleHandlerQueue: DispatchQueue(label: "system-screen-probe")
        )
        try await stream.startCapture()
        try await Task.sleep(nanoseconds: 7_000_000_000)
        try await stream.stopCapture()

        let result = probe.snapshot()
        print(
            "probe=buffers:\(result.buffers) " +
                "screenBuffers:\(result.screenBuffers) " +
                "maxRms:\(result.maxRms) " +
                "error:\(result.error)"
        )
    }
}
