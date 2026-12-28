import CoreImage
import ReplayKit

/// Runs only while the person is sharing their screen. It waits for the screen
/// to change and be still again, asks for the next step, and tells the person.
/// It holds one small picture at a time: iOS stops an extension over 50 MB.
final class SampleHandler: RPBroadcastSampleHandler {
    private let context = CIContext(options: [.cacheIntermediates: false])
    private let teller = Teller()
    private let api = Api()
    private var last = Date.distantPast
    private var lastPrint: [UInt8] = []
    private var changedAt = Date()
    private var askedPrint: [UInt8] = []
    private var asking = false

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        CFNotificationCenterAddObserver(CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque(), { _, me, _, _, _ in
            guard let me else { return }
            Unmanaged<SampleHandler>.fromOpaque(me).takeUnretainedValue().stopKindly()
        }, Shared.pleaseStop as CFString, nil, .deliverImmediately)
    }

    override func broadcastFinished() {
        CFNotificationCenterRemoveEveryObserver(CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque())
        Shared.forget()
    }

    /// iOS shows this sentence to the person, in place of "stopped due to an error".
    private func stopKindly() {
        let words = Words(Shared.store.string(forKey: "lang") ?? "en")
        finishBroadcastWithError(NSError(domain: "Tapalong", code: 0, userInfo: [NSLocalizedFailureReasonErrorKey: words["done_title"]]))
    }

    override func processSampleBuffer(_ buffer: CMSampleBuffer, with type: RPSampleBufferType) {
        guard type == .video, Date().timeIntervalSince(last) > 0.5, let pixels = CMSampleBufferGetImageBuffer(buffer) else { return }
        last = Date()
        autoreleasepool {
            var image = CIImage(cvPixelBuffer: pixels)
            if let n = CMGetAttachment(buffer, key: RPVideoSampleOrientationKey as CFString, attachmentModeOut: nil) as? NSNumber,
               let o = CGImagePropertyOrientation(rawValue: n.uint32Value) { image = image.oriented(o) }
            if let state = Shared.state { try? Data().write(to: state) }

            let print = small(image)
            if differs(print, lastPrint) { lastPrint = print; changedAt = Date() }
            guard !asking, Date().timeIntervalSince(changedAt) > 1.6, differs(print, askedPrint) else { return }
            guard var job = Job.read(), !job.tapalongIsOpen, job.goesOn, job.trouble == nil, job.looks < Job.mostLooks else { return }
            guard let picture = picture(image) else { return }
            askedPrint = print
            asking = true
            job.record("the screen changed after this")
            job.looks += 1
            Task { await self.ask(job, picture) }
        }
    }

    private func ask(_ job: Job, _ picture: Picture) async {
        var job = job
        do { job.step = try await api.step(job.question(picture)); job.said = nil }
        catch { job.trouble = (error as? Trouble)?.code ?? "busy" }
        asking = false
        // The person may have stopped, or gone back to Tapalong, while we were thinking.
        guard let now = Job.read(), !now.tapalongIsOpen, now.task == job.task else { return }
        job.save()
        Shared.tell(Shared.newStep)
        await teller.tell(job)
    }

    private func picture(_ full: CIImage) -> Picture? {
        let k = min(1, 1400 / max(full.extent.width, full.extent.height))
        let image = full.transformed(by: CGAffineTransform(scaleX: k, y: k))
        let quality = [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.72]
        guard let jpeg = context.jpegRepresentation(of: image, colorSpace: CGColorSpaceCreateDeviceRGB(), options: quality) else { return nil }
        return Picture(jpeg: jpeg, width: Int(image.extent.width), height: Int(image.extent.height))
    }

    /// A tiny copy of the screen, to notice change without keeping pictures.
    private func small(_ image: CIImage) -> [UInt8] {
        let w = 24, h = 48
        let s = image.transformed(by: CGAffineTransform(translationX: -image.extent.minX, y: -image.extent.minY))
            .transformed(by: CGAffineTransform(scaleX: CGFloat(w) / image.extent.width, y: CGFloat(h) / image.extent.height))
        var out = [UInt8](repeating: 0, count: w * h * 4)
        context.render(s, toBitmap: &out, rowBytes: w * 4, bounds: CGRect(x: 0, y: 0, width: w, height: h), format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB())
        return out
    }
    /// 3% of the screen: more than a clock, a cursor or Tapalong's own message arriving.
    /// The top tenth is left out, because that is where the message arrives.
    private func differs(_ a: [UInt8], _ b: [UInt8]) -> Bool {
        guard a.count == b.count else { return true }
        // Rows are drawn from the bottom up or the top down depending on the system, so leave out both ends.
        let row = 24 * 4, from = row * 6, to = a.count - row * 6
        var changed = 0
        for i in stride(from: from, to: to, by: 4) where abs(Int(a[i]) - Int(b[i])) + abs(Int(a[i + 1]) - Int(b[i + 1])) > 24 { changed += 1 }
        return changed > (to - from) / 4 * 3 / 100
    }
}
