import AVFoundation

extension AVSpeechSynthesisVoice {
    /// The best voice on this phone for a language, or nil: the wrong voice is worse than silence.
    static func forLanguage(_ lang: String) -> AVSpeechSynthesisVoice? {
        if let v = AVSpeechSynthesisVoice(language: lang) { return v }
        let base = lang.split(separator: "-")[0]
        return speechVoices().filter { $0.language.split(separator: "-")[0] == base }.max { $0.quality.rawValue < $1.quality.rawValue }
    }
}
