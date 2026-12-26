// Combine the two generated test bars and a fixed measurement tone on
// disposable Mac runners without ffmpeg. All inputs live in a temp folder.
import AVFoundation
import Foundation

let paths = CommandLine.arguments.dropFirst().map { URL(fileURLWithPath: $0) }
guard paths.count == 3 else { fatalError("Expected the local test paths") }
let mix = AVMutableComposition()
let range = CMTimeRange(start: .zero, duration: CMTime(value: 10, timescale: 1))
for (file, kind) in [(paths[0], AVMediaType.video), (paths[1], AVMediaType.audio)] {
    let source = AVURLAsset(url: file)
    let tracks = try await source.loadTracks(withMediaType: kind)
    guard let track = tracks.first,
          let out = mix.addMutableTrack(withMediaType: kind, preferredTrackID: kCMPersistentTrackID_Invalid) else {
        fatalError("Missing generated track")
    }
    try out.insertTimeRange(range, of: track, at: .zero)
}
guard let writer = AVAssetExportSession(asset: mix, presetName: AVAssetExportPresetHighestQuality) else {
    fatalError("No local MP4 encoder")
}
try await writer.export(to: paths[2], as: .mp4)
