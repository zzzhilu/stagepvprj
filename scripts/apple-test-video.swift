// Generate a silent, synthetic H.264 test locally. No project images or audio.
import AVFoundation
import Foundation

let width = 384, height = 192
let url = URL(fileURLWithPath: CommandLine.arguments[1])
let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
let settings: [String: Any] = [
    AVVideoCodecKey: AVVideoCodecType.h264,
    AVVideoWidthKey: width,
    AVVideoHeightKey: height,
    AVVideoCompressionPropertiesKey: [
        AVVideoAverageBitRateKey: 180000,
        AVVideoMaxKeyFrameIntervalKey: 12,
        AVVideoAllowFrameReorderingKey: false
    ]
]
let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
let adapter = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
guard writer.canAdd(input) else { fatalError("No H.264 writer") }
writer.add(input)
guard writer.startWriting() else { fatalError("Encoder unavailable") }
writer.startSession(atSourceTime: .zero)
let deadline = Date().addingTimeInterval(55)
for n in 0..<120 {
    while !input.isReadyForMoreMediaData {
        guard Date() < deadline && writer.status == .writing else { fatalError("Encoder stalled") }
        Thread.sleep(forTimeInterval: 0.01)
    }
    var raw: CVPixelBuffer?
    let status = CVPixelBufferCreate(kCFAllocatorDefault, width, height, kCVPixelFormatType_32BGRA, nil, &raw)
    guard status == kCVReturnSuccess, let buffer = raw else { fatalError("Pixel buffer") }
    CVPixelBufferLockBaseAddress(buffer, [])
    let image = CVPixelBufferGetBaseAddress(buffer)!.assumingMemoryBound(to: UInt32.self)
    let stride = CVPixelBufferGetBytesPerRow(buffer) / 4
    for y in 0..<height {
        let row = image.advanced(by: stride * y)
        row.initialize(repeating: n < 60 ? 0xffff0000 : 0xff00ff00, count: width / 2)
        row.advanced(by: width / 2).initialize(repeating: 0xff0000ff, count: width / 2)
    }
    CVPixelBufferUnlockBaseAddress(buffer, [])
    guard adapter.append(buffer, withPresentationTime: CMTime(value: Int64(n), timescale: 12)) else {
        fatalError("Cannot append frame")
    }
}
input.markAsFinished()
writer.endSession(atSourceTime: CMTime(value: 10, timescale: 1))
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
guard done.wait(timeout: .now() + 45) == .success && writer.status == .completed else {
    fatalError("Cannot finish test movie")
}
