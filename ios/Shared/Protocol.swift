import Foundation

struct Open: Codable, Equatable { let what: String; let value: String }
struct Box: Codable, Equatable { let x, y, w, h: Int }

struct Step: Codable, Equatable {
    let kind: String
    let say: String
    let box: Box?
    let type_text: String?
    let careful: Bool
    let open: Open?
}

struct Past: Codable, Equatable { let say: String; let result: String }

struct Picture: Equatable { let jpeg: Data; let width: Int; let height: Int }

struct Question: Encodable {
    struct Screen: Encodable { let width, height: Int; let image: String; let elements: [Int] = [] }
    let lang: String
    let platform = "ios"
    let task: String
    let said: String?
    let history: [Past]
    let screen: Screen?
}

struct Trouble: Error, Equatable { let code: String }

/// The same three calls as every other version of Tapalong.
actor Api {
    private let base: URL
    private let store: UserDefaults
    init(base: URL = URL(string: Bundle.main.object(forInfoDictionaryKey: "TapalongServer") as? String ?? "") ?? URL(string: "http://localhost:8787")!, store: UserDefaults = Shared.store) {
        self.base = base; self.store = store
    }

    func step(_ q: Question) async throws -> Step {
        let data = try await withDevice("POST", "v1/step", try JSONEncoder().encode(q))
        guard let step = try? JSONDecoder().decode(Step.self, from: data) else { throw Trouble(code: "busy") }
        return step
    }

    func strings(_ lang: String) async throws -> [String: String] {
        let data = try await withDevice("GET", "v1/strings?lang=\(lang)", nil)
        guard let words = try? JSONDecoder().decode([String: String].self, from: data) else { throw Trouble(code: "busy") }
        return words
    }

    private struct Token: Decodable { let token: String }
    private struct Failure: Decodable { let error: String }

    private func withDevice(_ method: String, _ path: String, _ body: Data?) async throws -> Data {
        for _ in 0..<2 {
            let token: String
            if let t = store.string(forKey: "token") { token = t } else {
                token = try JSONDecoder().decode(Token.self, from: try await send("POST", "v1/device", Data(), nil)).token
                store.set(token, forKey: "token")
            }
            do { return try await send(method, path, body, token) }
            catch let e as Trouble where e.code == "device" { store.removeObject(forKey: "token") }
        }
        throw Trouble(code: "busy")
    }

    private func send(_ method: String, _ path: String, _ body: Data?, _ token: String?) async throws -> Data {
        guard let url = URL(string: path, relativeTo: base.absoluteString.hasSuffix("/") ? base : URL(string: base.absoluteString + "/")) else { throw Trouble(code: "busy") }
        var r = URLRequest(url: url, timeoutInterval: 100)
        r.httpMethod = method
        r.httpBody = body
        if body != nil { r.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        if let token { r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let data: Data, response: URLResponse
        do { (data, response) = try await URLSession.shared.data(for: r) }
        catch is CancellationError { throw CancellationError() }
        catch let e as URLError where e.code == .cancelled { throw CancellationError() }
        catch { throw Trouble(code: "offline") }
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            let code = (try? JSONDecoder().decode(Failure.self, from: data))?.error ?? "busy"
            throw Trouble(code: ["limit", "declined", "device"].contains(code) ? code : "busy")
        }
        return data
    }
}
