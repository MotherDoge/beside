import Foundation

/// What the app and the screen-sharing extension both need to know. They are
/// separate programs, so they pass pictures through a folder they share.
enum Shared {
    static let group = "group.app.tapalong.helper"
    static let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    static var picture: URL? { folder?.appendingPathComponent("screen.jpg") }
    static var job: URL? { folder?.appendingPathComponent("job.json") }
    /// Settings live here too, so both programs speak the same language.
    static var store: UserDefaults { UserDefaults(suiteName: group) ?? .standard }
    static var state: URL? { folder?.appendingPathComponent("sharing") }

    /// The extension touches this file about once a second while it can see the screen.
    static func isSharing(now: Date = Date()) -> Bool {
        guard let path = state?.path, let t = (try? FileManager.default.attributesOfItem(atPath: path))?[.modificationDate] as? Date else { return false }
        return now.timeIntervalSince(t) < 4
    }
    static func forget() {
        for u in [picture, state].compactMap({ $0 }) { try? FileManager.default.removeItem(at: u) }
    }

    /// Darwin notifications carry no data, only "something happened". They work across programs.
    static let newStep = "app.tapalong.helper.step"
    static let pleaseStop = "app.tapalong.helper.stop"
    static func tell(_ name: String) {
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName(name as CFString), nil, nil, true)
    }
}

/// What is being helped with. The app starts it; while the person is in other
/// apps iOS puts the app to sleep, and the extension carries it on.
struct Job: Codable, Equatable {
    var lang: String
    var task: String
    var said: String?
    var history: [Past] = []
    var step: Step?
    var trouble: String?
    /// The app is on the screen, so there is nothing for the extension to look at.
    var tapalongIsOpen = true
    /// Looks the extension has taken by itself since the person last pressed something.
    var looks = 0

    static let mostLooks = 25
    var goesOn: Bool { step.map { ["tap", "type", "scroll", "wait"].contains($0.kind) } ?? true }

    mutating func record(_ result: String) {
        if let step { history.append(Past(say: step.say, result: result)) }
        step = nil; trouble = nil
    }

    static func read() -> Job? { Shared.job.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(Job.self, from: $0) } }
    func save() { if let u = Shared.job { try? JSONEncoder().encode(self).write(to: u, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) } }
    static func end() { if let u = Shared.job { try? FileManager.default.removeItem(at: u) } }

    func question(_ p: Picture?) -> Question {
        Question(lang: lang, task: task, said: said, history: history,
                 screen: p.map { .init(width: $0.width, height: $0.height, image: $0.jpeg.base64EncodedString()) })
    }
}
