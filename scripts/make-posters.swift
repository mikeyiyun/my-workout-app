// Saves the first frame of each clip as its cover image (macOS only).
//   clips/<name>.mp4  ->  posters/<name>.jpg   (existing covers are overwritten)
//
// Usage, from the project root:
//   swift scripts/make-posters.swift plans/tennis-fullbody-workout

import AVFoundation
import AppKit

let args = CommandLine.arguments
guard args.count == 2 else {
    print("Usage: swift scripts/make-posters.swift <plan folder>")
    exit(1)
}

let plan = URL(fileURLWithPath: args[1], isDirectory: true)
let clips = plan.appendingPathComponent("clips")
let posters = plan.appendingPathComponent("posters")
let fm = FileManager.default

guard let files = try? fm.contentsOfDirectory(atPath: clips.path) else {
    print("No clips folder found at \(clips.path)")
    exit(1)
}
let videos = files.filter { $0.lowercased().hasSuffix(".mp4") && !$0.hasPrefix(".") }.sorted()
if videos.isEmpty {
    print("No .mp4 files in \(clips.path)")
    exit(1)
}

var failures = 0
for file in videos {
    let name = (file as NSString).deletingPathExtension + ".jpg"
    do {
        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: clips.appendingPathComponent(file)))
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 720, height: 1280)
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = .zero
        let frame = try generator.copyCGImage(at: .zero, actualTime: nil)
        guard let jpeg = NSBitmapImageRep(cgImage: frame)
            .representation(using: .jpeg, properties: [.compressionFactor: 0.8]) else {
            throw CocoaError(.fileWriteUnknown)
        }
        try fm.createDirectory(at: posters, withIntermediateDirectories: true)
        try jpeg.write(to: posters.appendingPathComponent(name), options: .atomic)
        print("OK      \(file) -> posters/\(name)")
    } catch {
        failures += 1
        print("FAILED  \(file): \(error.localizedDescription)")
    }
}
print("\(videos.count - failures) of \(videos.count) covers created")
exit(failures == 0 ? 0 : 1)
