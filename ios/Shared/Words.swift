import Foundation

struct Language: Identifiable, Equatable { let code, own, name: String; let bundled: Bool; var id: String { code } }

/// The words on the buttons. 39 languages are in the app; the server makes the rest on first use.
struct Words {
    private var now: [String: String]
    private static let english = load("en") ?? [:]
    private static let folder = (Shared.folder ?? FileManager.default.temporaryDirectory).appendingPathComponent("words")

    init(_ tag: String) { let k = Self.key(tag); now = Self.load(k) ?? Self.saved(k) ?? Self.english }
    subscript(_ key: String) -> String { now[key].flatMap { $0.isEmpty ? nil : $0 } ?? Self.english[key] ?? key }
    func named(_ key: String, _ name: String) -> String { self[key].replacingOccurrences(of: "{name}", with: name) }

    static func has(_ tag: String) -> Bool { let k = key(tag); return load(k) != nil || saved(k) != nil }
    static func get(_ tag: String, _ api: Api) async throws {
        guard !has(tag) else { return }
        let words = try await api.strings(tag)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? JSONEncoder().encode(words).write(to: folder.appendingPathComponent(key(tag) + ".json"))
    }

    private static func load(_ key: String) -> [String: String]? {
        Bundle.main.url(forResource: key, withExtension: "json", subdirectory: "strings").flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode([String: String].self, from: $0) }
    }
    private static func saved(_ key: String) -> [String: String]? {
        (try? Data(contentsOf: folder.appendingPathComponent(key + ".json"))).flatMap { try? JSONDecoder().decode([String: String].self, from: $0) }
    }

    /// Script first, region ignored: zh-TW needs zh-Hant, hi-IN is just hi. Same rule as the server.
    static func key(_ tag: String) -> String {
        let l = Locale.Language(identifier: tag)
        guard let base = l.languageCode?.identifier else { return "en" }
        let script = Locale.Language(identifier: l.maximalIdentifier).script?.identifier
        let usual = Locale.Language(identifier: Locale.Language(identifier: base).maximalIdentifier).script?.identifier
        return script == nil || script == usual ? base : "\(base)-\(script!)"
    }

    static func rightToLeft(_ tag: String) -> Bool { Locale.Language(identifier: tag).characterDirection == .rightToLeft }

    static func languages(in tag: String) -> [Language] {
        let here = Locale(identifier: tag)
        let bundled = Set((Bundle.main.urls(forResourcesWithExtension: "json", subdirectory: "strings") ?? []).map { $0.deletingPathExtension().lastPathComponent })
        return bundled.union(more).compactMap { code in
            guard let own = Locale(identifier: code).localizedString(forIdentifier: code), own != code else { return nil }
            return Language(code: code, own: own, name: here.localizedString(forIdentifier: code) ?? own, bundled: bundled.contains(code))
        }.sorted { ($0.bundled ? 0 : 1, $0.own.lowercased()) < ($1.bundled ? 0 : 1, $1.own.lowercased()) }
    }
    private static let more = "af ak am as az be bg bho bm bs ca ceb ckb cy da ee et eu fi fo fy ga gd gl gn ha haw hr ht hy ig ilo is jv ka kk km ku ky lb lg ln lo lt lv mai mg mi mk mn my ne no ny om or ps qu rw sd si sk sl sm sn so sq sr st su tg ti tk to tt ug uz wo xh yi yo yue zu".split(separator: " ").map(String.init)
}
