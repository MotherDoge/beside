import SwiftUI
import UIKit
import UserNotifications

/// One request for help, from the question to "all done". The twin of
/// desktop/src/lib/session.js, with the difference an iPhone makes: Tapalong
/// can't draw on other apps. Here it answers and gives the first step; once
/// the person is in another app, Broadcast/SampleHandler.swift carries on.
@MainActor @Observable final class Helper {
    enum Page: Equatable { case home, listening, typing(note: String?), unheard, thinking, step(Step), trouble(String), goAhead }

    private(set) var page = Page.home
    private(set) var sharing = false
    private(set) var level: Float = 0
    private(set) var asked = ""
    /// A picture of the screen the person picked, sent with their next question.
    var chosen: Picture?

    var lang: String { didSet { store.set(lang, forKey: "lang"); words = Words(lang) } }
    private(set) var words: Words
    var size: Double { didSet { store.set(size, forKey: "size") } }
    var readAloud: Bool { didSet { store.set(readAloud, forKey: "readAloud") } }
    var agreed: Bool { didSet { store.set(agreed, forKey: "agreed") } }
    var trustedName: String { didSet { store.set(trustedName, forKey: "trustedName") } }
    var trustedPhone: String { didSet { store.set(trustedPhone, forKey: "trustedPhone") } }

    let api = Api()
    @ObservationIgnored private let store = Shared.store
    @ObservationIgnored private let voice = Voice()
    @ObservationIgnored private var job: Job?
    @ObservationIgnored private var work: Task<Void, Never>?

    init() {
        let first = store.string(forKey: "lang") ?? Locale.preferredLanguages.first ?? "en"
        lang = first; words = Words(first)
        size = store.object(forKey: "size") as? Double ?? 1
        readAloud = store.object(forKey: "readAloud") as? Bool ?? true
        agreed = store.bool(forKey: "agreed")
        trustedName = store.string(forKey: "trustedName") ?? ""
        trustedPhone = store.string(forKey: "trustedPhone") ?? ""
    }

    var languageChosen: Bool { store.string(forKey: "lang") != nil }
    func checkSharing() { sharing = Shared.isSharing() }
    func stopSharing() { Shared.tell(Shared.pleaseStop); sharing = false }

    // ---- coming and going ------------------------------------------------------------
    func opened() {
        checkSharing()
        guard var now = Job.read() else { return }
        now.tapalongIsOpen = true; now.looks = 0; now.save(); job = now
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        // Show where the extension has got to.
        if let s = now.step { page = .step(s) } else if let t = now.trouble { page = .trouble(t) }
    }
    func left() {
        voice.cancel()
        guard var now = job else { return }
        now.tapalongIsOpen = false; now.save(); job = now
    }

    // ---- the person's words ------------------------------------------------------------
    /// From the home page a question starts afresh; from a step it goes on.
    func send(_ q: String) {
        asked = q
        if job?.step == nil { job = Job(lang: lang, task: q) } else { job?.record("they said: \(q)"); job?.said = q }
        next()
    }
    func did() { job?.record("they say they did it"); next() }
    func notFound() { job?.record("they could not find it"); job?.said = "I can't find it."; next() }
    func open(_ url: URL) {
        UIApplication.shared.open(url) { [weak self] ok in
            guard let self else { return }
            job?.record(ok ? "they pressed the button and it opened" : "it could not be opened")
            if ok { job?.save() } else { next() }
        }
    }
    func retry() { next() }
    func stop() { voice.hush(); voice.cancel(); work?.cancel(); job = nil; chosen = nil; Job.end(); page = .home }
    func back() { voice.cancel(); page = job?.step.map(Page.step) ?? .home }

    // ---- asking ------------------------------------------------------------------------
    func talk() {
        work?.cancel()
        work = Task {
            let ok = await Voice.allowed()
            if Task.isCancelled { return }
            guard ok, voice.listen(lang, level: { [weak self] in self?.level = $0 }, done: { [weak self] text in
                if text.isEmpty { self?.page = .unheard } else { self?.send(text) }
            }) else { page = .typing(note: words["err_mic"]); return }
            page = .listening
        }
    }
    func finishTalking() { voice.finish() }
    func type() { voice.cancel(); work?.cancel(); page = .typing(note: nil) }
    func sayAgain() {
        guard let step = job?.step else { return }
        voice.say(step.kind == "danger" ? "\(words["danger_title"]) \(step.say)" : step.say, lang)
    }

    // ---- one step ----------------------------------------------------------------------
    private func next() {
        let picture = chosen
        chosen = nil
        work?.cancel()
        voice.hush()
        guard var now = job else { return }
        now.trouble = nil; now.looks = 0; now.save(); job = now
        // With the screen shared, looking is worth more than guessing: send them to the app they need.
        if picture == nil, Shared.isSharing() { page = .goAhead; return }
        page = .thinking
        work = Task {
            do {
                let s = try await api.step(now.question(picture))
                try Task.checkCancellation()
                now.step = s; now.said = nil; now.save(); job = now
                page = .step(s)
                if readAloud { sayAgain() }
            } catch {
                if Task.isCancelled || error is CancellationError { return }
                page = .trouble((error as? Trouble)?.code ?? "busy")
            }
        }
    }

    /// iPhones let an app open web pages, the phone and its own settings, not another app by its name.
    static func address(_ o: Open) -> URL? {
        switch o.what {
        case "web": return URL(string: o.value).flatMap { $0.scheme == "https" ? $0 : nil }
        case "dial": return URL(string: "tel:" + o.value.filter { "+0123456789".contains($0) })
        default: return nil
        }
    }
}
