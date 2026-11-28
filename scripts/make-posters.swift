// Saves the first frame of an exercise clip as its cover image (macOS only).
//   <exercise folder>/clip.mp4  ->  <exercise folder>/poster.jpg   (an existing cover is overwritten)
//
// Usage, from the project root, naming one or more exercise folders:
//   swift scripts/make-posters.swift library/exercises/EX-0001-barbell-back-squat

import AVFoundation
import AppKit

let folders = CommandLine.arguments.dropFirst().map { URL(fileURLWithPath: $0, isDirectory: true) }
guard !folders.isEmpty else {
    print("Usage: swift scripts/make-posters.swift <exercise folder> ...")
    exit(1)
}
var failures = 0
for folder in folders {
    let name = folder.lastPathComponent
    do {
        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: folder.appendingPathComponent("clip.mp4")))
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 720, height: 1280)
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = .zero
        let frame = try generator.copyCGImage(at: .zero, actualTime: nil)
        guard let jpeg = NSBitmapImageRep(cgImage: frame)
            .representation(using: .jpeg, properties: [.compressionFactor: 0.8]) else {
            throw CocoaError(.fileWriteUnknown)
        }
        try jpeg.write(to: folder.appendingPathComponent("poster.jpg"), options: .atomic)
        print("OK      \(name)/poster.jpg")
    } catch {
        failures += 1
        print("FAILED  \(name): \(error.localizedDescription)")
    }
}
print("\(folders.count - failures) of \(folders.count) covers created")
exit(failures == 0 ? 0 : 1)
