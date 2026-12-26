// Inspect the synthetic ten-second capture in the disposable runner. Return
// numbers only. The file, decoded image and PCM never leave this machine.
import Foundation
import AVFoundation
import CoreGraphics

func countColors(_ image: CGImage) -> [Int] {
    let rgba = CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
    guard let ctx = CGContext(data: nil, width: 160, height: 90, bitsPerComponent: 8,
                              bytesPerRow: 640, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: rgba),
          let data = ctx.data else { fatalError("No image buffer") }
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: 160, height: 90))
    let rgb = data.assumingMemoryBound(to: UInt8.self)
    var totals = [0, 0, 0]
    for i in stride(from: 0, to: 160 * 90 * 4, by: 4) {
        for j in 0..<3 {
            let v = Int(rgb[i+j])
            let other = max(rgb[i+(j+1)%3], rgb[i+(j+2)%3])
            if v > 140 && v > Int(other) + 65 { totals[j] += 1 }
        }
    }
    return totals
}

// The synthetic left panel switches from red to green exactly at 5 s.
// Read the timestamps of decoded frames so we can distinguish startup
// latency from missing frames or a truncated tail in a short recording.
func inspectFrames(_ asset: AVAsset, _ track: AVAssetTrack) throws -> [String: Any] {
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
    ])
    output.alwaysCopiesSampleData = false
    reader.add(output)
    guard reader.startReading() else { fatalError("Cannot decode recorded frames") }
    var first = -1.0, last = -1.0, maxGap = 0.0
    var lastRed = -1.0, firstGreen = -1.0, gapAt = 0.0
    var counts = Array(repeating: 0, count: 12)
    while let sample = output.copyNextSampleBuffer() {
        guard let frame = CMSampleBufferGetImageBuffer(sample) else { continue }
        let t = CMSampleBufferGetPresentationTimeStamp(sample).seconds
        if !t.isFinite { continue }
        if first < 0 { first = t }
        if last >= 0 && t - last > maxGap { maxGap = t - last; gapAt = last }
        last = t
        counts[min(counts.count - 1, max(0, Int(t)))] += 1
        CVPixelBufferLockBaseAddress(frame, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(frame, .readOnly) }
        guard let p = CVPixelBufferGetBaseAddress(frame)?.assumingMemoryBound(to: UInt8.self) else { continue }
        let row = CVPixelBufferGetBytesPerRow(frame)
        var red = 0, green = 0
        for y in stride(from: 8, to: CVPixelBufferGetHeight(frame), by: 16) {
            for x in stride(from: 8, to: CVPixelBufferGetWidth(frame), by: 16) {
                let i = y * row + x * 4
                let b = Int(p[i]), g = Int(p[i+1]), r = Int(p[i+2])
                if r > 140 && r > max(g,b) + 65 { red += 1 }
                if g > 140 && g > max(r,b) + 65 { green += 1 }
            }
        }
        if red > 10 { lastRed = t }
        if green > 10 && firstGreen < 0 { firstGreen = t }
    }
    return ["first": first, "last": last, "lastRed": lastRed, "firstGreen": firstGreen,
            "counts": counts, "maxGap": maxGap, "gapAt": gapAt, "complete": reader.status == .completed]
}

func measure(_ asset: AVAsset, _ track: AVAssetTrack) throws -> [String: Double] {
    let reader = try AVAssetReader(asset: asset)
    let options: [String: Any] = [
        AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16,
        AVLinearPCMIsFloatKey: false, AVLinearPCMIsNonInterleaved: false, AVLinearPCMIsBigEndianKey: false
    ]
    let pcm = AVAssetReaderTrackOutput(track: track, outputSettings: options)
    reader.add(pcm)
    guard reader.startReading() else { fatalError("Cannot read test tone") }
    var crossings = 0
    var high = false
    var active = 0.0
    var span = 0.0
    var silent = 0.0
    var flat = 0.0
    var leading = 0.0
    var count = 0
    var windows: [Double] = []
    while let buffer = pcm.copyNextSampleBuffer() {
        guard let format = CMSampleBufferGetFormatDescription(buffer),
              let info = CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee,
              let block = CMSampleBufferGetDataBuffer(buffer) else { continue }
        let length = CMBlockBufferGetDataLength(block)
        var samples = [Int16](repeating: 0, count: length/2)
        let status = samples.withUnsafeMutableBytes { bytes in
            CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: bytes.baseAddress!)
        }
        guard status == noErr else { continue }
        var audible = false
        let dt = 1.0 / info.mSampleRate
        for i in stride(from: 0, to: samples.count, by: Int(info.mChannelsPerFrame)) {
            span += dt
            silent += dt
            if samples[i] < -80 { high = false }
            if samples[i] > 80 {
                audible = true
                if crossings == 0 { leading = silent }
                flat = max(flat, silent)
                silent = 0
                if !high { crossings += 1; count += 1 }
                high = true
            }
            // The whole-buffer estimate includes partial silence around
            // encoder startup. Measure pitch and dropouts separately.
            if span >= 0.25 {
                windows.append(Double(count) / span)
                count = 0
                span = 0
            }
        }
        if audible { active += Double(CMSampleBufferGetNumSamples(buffer)) / info.mSampleRate }
    }
    windows.sort()
    return ["loud": active, "overall": Double(crossings) / max(0.001, active),
            "frequency": windows.isEmpty ? 0.0 : windows[windows.count / 2],
            "maxGap": max(flat, silent), "leading": leading, "trailing": silent,
            "windows": Double(windows.count),
            "toneWindows": Double(windows.filter { $0 > 612 && $0 < 628 }.count)]
}

let source = AVURLAsset(url: URL(fileURLWithPath: CommandLine.arguments[1]))
let length = try await source.load(.duration)
let images = AVAssetImageGenerator(asset: source)
images.requestedTimeToleranceBefore = .zero
images.requestedTimeToleranceAfter = CMTime(value: 1, timescale: 2)
let first = try await images.image(at: CMTime(value: 1, timescale: 1))
let later = try await images.image(at: CMTime(value: 7, timescale: 1))
let audio = try await source.loadTracks(withMediaType: .audio)
let video = try await source.loadTracks(withMediaType: .video)
let level = try audio.first.map { try measure(source, $0) } ?? [:]
var result: [String: Any] = [
    "duration": length.seconds, "first": countColors(first.image), "later": countColors(later.image),
    "tracks": audio.count, "resolution": [first.image.width, first.image.height]
]
for (k,v) in level { result[k] = v }
if let track = video.first { result["frames"] = try inspectFrames(source, track) }
let data = try JSONSerialization.data(withJSONObject: result)
print(String(decoding: data, as: UTF8.self))
