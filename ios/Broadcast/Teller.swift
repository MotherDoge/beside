import AVFoundation
import UserNotifications

/// Tells the person the next step while they are in another app: written, as a
/// message at the top of the screen, and spoken, as that message's sound.
final class Teller {
    private let synth = AVSpeechSynthesizer()

    func tell(_ job: Job) async {
        let words = Words(job.lang)
        let content = UNMutableNotificationContent()
        if let s = job.step {
            content.title = s.kind == "danger" ? words["danger_title"] : s.careful ? words["careful_title"] : s.kind == "done" ? words["done_title"] : "Tapalong"
            content.body = s.type_text.map { "\(s.say)\n\(words["write_this"]) \($0)" } ?? s.say
        } else {
            content.title = "Tapalong"
            content.body = words["err_\(job.trouble ?? "busy")"]
        }
        content.sound = .default
        if Shared.store.object(forKey: "readAloud") as? Bool ?? true,
           let name = await speech((job.step?.kind == "danger" ? content.title + " " : "") + (job.step?.say ?? content.body), job.lang) {
            content.sound = UNNotificationSound(named: UNNotificationSoundName(name))
        }
        content.interruptionLevel = .active
        let center = UNUserNotificationCenter.current()
        // Always one message, the newest step.
        center.removeAllDeliveredNotifications()
        try? await center.add(UNNotificationRequest(identifier: "step", content: content, trigger: nil))
    }

    /// Writes the words as sound into the folder iOS plays message sounds from. At most 30 seconds.
    private func speech(_ text: String, _ lang: String) async -> String? {
        guard let voice = AVSpeechSynthesisVoice.forLanguage(lang), let sounds = Shared.folder?.appendingPathComponent("Library/Sounds") else { return nil }
        try? FileManager.default.createDirectory(at: sounds, withIntermediateDirectories: true)
        for old in (try? FileManager.default.contentsOfDirectory(at: sounds, includingPropertiesForKeys: nil)) ?? [] { try? FileManager.default.removeItem(at: old) }
        let name = "step-\(Int(Date().timeIntervalSince1970)).caf"
        let u = AVSpeechUtterance(string: text)
        u.voice = voice; u.rate = AVSpeechUtteranceDefaultSpeechRate * 0.9
        return await withCheckedContinuation { (c: CheckedContinuation<String?, Never>) in
            let out = Recording(url: sounds.appendingPathComponent(name)) { ok in c.resume(returning: ok ? name : nil) }
            synth.write(u) { out.add($0) }
            DispatchQueue.global().asyncAfter(deadline: .now() + 6) { out.finish(false) }
        }
    }
}

private final class Recording {
    private let url: URL
    private var file: AVAudioFile?
    private var done: ((Bool) -> Void)?
    private let lock = NSLock()
    init(url: URL, done: @escaping (Bool) -> Void) { self.url = url; self.done = done }

    /// An empty piece means the end.
    func add(_ b: AVAudioBuffer) {
        guard let p = b as? AVAudioPCMBuffer, p.frameLength > 0 else { return finish(file != nil) }
        do {
            if file == nil { file = try AVAudioFile(forWriting: url, settings: p.format.settings, commonFormat: p.format.commonFormat, interleaved: p.format.isInterleaved) }
            try file?.write(from: p)
        } catch { finish(false) }
    }
    func finish(_ ok: Bool) {
        lock.lock(); let d = done; done = nil; lock.unlock()
        if d != nil { file = nil }
        d?(ok)
    }
}
