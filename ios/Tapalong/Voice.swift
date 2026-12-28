import AVFoundation
import Speech

/// Hears one question and reads steps aloud. It listens only after the person
/// presses the button.
@MainActor final class Voice: NSObject {
    private let synth = AVSpeechSynthesizer()
    private let engine = AVAudioEngine()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var heard = ""
    private var quiet: Task<Void, Never>?
    private var finished: ((String) -> Void)?

    // ---- speaking ---------------------------------------------------------------
    /// A language the phone has no voice for is shown and not read: the wrong voice is worse than silence.
    func say(_ text: String, _ lang: String) {
        hush()
        guard let voice = AVSpeechSynthesisVoice.forLanguage(lang) else { return }
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
        try? AVAudioSession.sharedInstance().setActive(true)
        let u = AVSpeechUtterance(string: text)
        u.voice = voice
        u.rate = AVSpeechUtteranceDefaultSpeechRate * 0.9
        synth.speak(u)
    }
    func hush() { synth.stopSpeaking(at: .immediate) }

    // ---- listening --------------------------------------------------------------
    static func allowed() async -> Bool {
        let speech = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0 == .authorized) } }
        guard speech else { return false }
        return await AVAudioApplication.requestRecordPermission()
    }

    /// Calls `done` once, with "" when nothing was heard. Returns false when this phone can't listen in this language.
    func listen(_ lang: String, level: @escaping @MainActor (Float) -> Void, done: @escaping (String) -> Void) -> Bool {
        hush(); cancel()
        guard let recognizer = Self.recognizer(lang), recognizer.isAvailable else { return false }
        let r = SFSpeechAudioBufferRecognitionRequest()
        r.shouldReportPartialResults = true
        r.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
        do {
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(.playAndRecord, mode: .measurement, options: [.duckOthers, .defaultToSpeaker])
            try s.setActive(true, options: .notifyOthersOnDeactivation)
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate > 0 else { return false }
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { b, _ in
                r.append(b)
                guard let p = b.floatChannelData?[0], b.frameLength > 0 else { return }
                var sum: Float = 0
                for i in 0..<Int(b.frameLength) { sum += p[i] * p[i] }
                let loud = min(1, (sum / Float(b.frameLength)).squareRoot() * 12)
                Task { @MainActor in level(loud) }
            }
            engine.prepare()
            try engine.start()
        } catch { cancel(); return false }
        request = r; heard = ""; finished = done
        task = recognizer.recognitionTask(with: r) { [weak self] result, error in
            let text = result?.bestTranscription.formattedString, last = result?.isFinal ?? false, failed = error != nil
            Task { @MainActor in
                guard let self, self.request === r else { return }
                if let text { self.heard = text; self.waitForQuiet(2.8) }
                if last || failed { self.end() }
            }
        }
        waitForQuiet(9)
        return true
    }

    /// Older people pause for longer, so wait longer before deciding they have finished.
    private func waitForQuiet(_ seconds: Double) {
        quiet?.cancel()
        quiet = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            if !Task.isCancelled { self?.end() }
        }
    }
    func finish() { end() }
    private func end() { guard let f = finished else { return }; let text = heard; cancel(); f(text) }
    func cancel() {
        finished = nil; quiet?.cancel(); quiet = nil
        if engine.isRunning { engine.stop() }
        engine.inputNode.removeTap(onBus: 0)
        request?.endAudio(); request = nil
        task?.cancel(); task = nil
    }

    private static func recognizer(_ lang: String) -> SFSpeechRecognizer? {
        if let r = SFSpeechRecognizer(locale: Locale(identifier: lang)) { return r }
        let base = lang.split(separator: "-")[0]
        return SFSpeechRecognizer.supportedLocales().first { $0.identifier.prefix(while: { $0 != "-" && $0 != "_" }) == base }.flatMap(SFSpeechRecognizer.init(locale:))
    }
}
