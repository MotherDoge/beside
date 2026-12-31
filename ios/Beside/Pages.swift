import PhotosUI
import ReplayKit
import SwiftUI
import UserNotifications

struct Root: View {
    @Environment(Helper.self) private var helper
    @State private var settings = false
    @State private var choosing = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if !helper.languageChosen || choosing { LanguagePage { choosing = false } }
                else if !helper.agreed { PrivacyPage() }
                else if settings { SettingsPage(chooseLanguage: { settings = false; choosing = true }, close: { settings = false }) }
                else { HelpPage(settings: { settings = true }) }
            }.padding(20).frame(maxWidth: 620, alignment: .leading).frame(maxWidth: .infinity)
        }
        .foregroundStyle(Color.ink).background(.white)
        .environment(\.layoutDirection, Words.rightToLeft(helper.lang) ? .rightToLeft : .leftToRight)
        .environment(\.locale, Locale(identifier: helper.lang))
        .task { while !Task.isCancelled { helper.checkSharing(); try? await Task.sleep(for: .seconds(1)) } }
    }
}

struct LanguagePage: View {
    @Environment(Helper.self) private var helper
    let chosen: () -> Void
    @State private var find = ""
    @State private var note: String?
    @State private var all: [Language] = []

    var body: some View {
        let now = Words.key(helper.lang)
        Text(helper.words["language"]).writing(25, heavy: true).accessibilityAddTraits(.isHeader)
        if let mine = all.first(where: { $0.code == now }) { Touch(label: mine.own) { pick(helper.lang) } }
        if let note { Text(note).writing(19) }
        TextField(helper.words["find_language"], text: $find).writing(21).padding(14).overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.line, lineWidth: 2))
        LazyVStack(spacing: 8) {
            ForEach(all.filter { $0.code != now && (find.isEmpty || $0.own.localizedCaseInsensitiveContains(find) || $0.name.localizedCaseInsensitiveContains(find)) }) { l in
                Act(label: l.own == l.name ? l.own : "\(l.own)\n\(l.name)") { pick(l.code) }
            }
        }.onAppear { all = Words.languages(in: helper.lang) }
    }
    private func pick(_ tag: String) {
        Task {
            if !Words.has(tag) { note = helper.words["language_getting"] }
            do { try await Words.get(tag, helper.api); helper.lang = tag; chosen() } catch { note = helper.words["err_language"] }
        }
    }
}

struct PrivacyPage: View {
    @Environment(Helper.self) private var helper
    var body: some View {
        Text(helper.words["privacy_title"]).writing(25, heavy: true).accessibilityAddTraits(.isHeader)
        Text(helper.words["privacy_body"]).writing(19)
        Touch(label: helper.words["agree"]) {
            helper.agreed = true
            // Steps arrive as messages while the person is in other apps.
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
        }
    }
}

struct HelpPage: View {
    @Environment(Helper.self) private var helper
    @Environment(\.openURL) private var openURL
    let settings: () -> Void
    @State private var text = ""
    @FocusState private var writing: Bool

    var body: some View {
        let t = helper.words
        switch helper.page {
        case .home:
            title(t["home_title"])
            if let p = helper.chosen, let i = UIImage(data: p.jpeg) { Image(uiImage: i).resizable().scaledToFit().frame(maxHeight: 180).border(Color.line, width: 2).accessibilityHidden(true) }
            Touch(label: t["ask_button"], mic: true, press: helper.talk)
            Act(label: t["type_instead"], press: helper.type)
            ForEach(["example_1", "example_2", "example_3"], id: \.self) { k in Act(label: "“\(t[k])”") { helper.send(t[k]) } }
            Share()
            Act(label: t["settings"], press: settings)
        case .listening:
            title(t["listening"]); Text(t["listening_hint"]).writing(19)
            Pulse(level: helper.level)
            Touch(label: t["finished_talking"], press: helper.finishTalking)
            Act(label: t["type_instead"], press: helper.type)
            Act(label: t["back"], press: helper.back)
        case .typing(let note):
            if let note { say(note) }
            TextField(t["type_hint"], text: $text, axis: .vertical).lineLimit(2...5).writing(21).focused($writing)
                .padding(14).overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.line, lineWidth: 2)).onAppear { text = ""; writing = true }
            Touch(label: t["send_question"]) { let q = text.trimmingCharacters(in: .whitespacesAndNewlines); if !q.isEmpty { helper.send(q) } }
            Act(label: t["back"], press: helper.back)
        case .unheard:
            say(t["err_no_speech"])
            Touch(label: t["ask_button"], mic: true, press: helper.talk)
            Act(label: t["type_instead"], press: helper.type)
            Act(label: t["back"], press: helper.back)
        case .thinking:
            Text(helper.asked).writing(19)
            Pulse()
            say(t["thinking"])
            stop
        case .goAhead:
            title(t["sharing_now"]); say(t["share_body"])
            stop
        case .trouble(let code):
            say(t["err_\(["offline", "limit", "declined"].contains(code) ? code : "busy")"])
            if code != "limit" && code != "declined" { Touch(label: t["try_again"], press: helper.retry) }
            Act(label: t["something_else"], press: helper.stop)
        case .step(let s): step(s)
        }
    }

    @ViewBuilder private func step(_ s: Step) -> some View {
        let t = helper.words
        switch s.kind {
        case "done": title(t["done_title"]); say(s.say); Touch(label: t["something_else"], press: helper.stop)
        case "danger":
            Text(t["danger_title"]).writing(27, heavy: true).foregroundStyle(Color.danger).accessibilityAddTraits(.isHeader)
            say(s.say)
            if !helper.trustedName.isEmpty, !helper.trustedPhone.isEmpty, let url = Helper.address(Open(what: "dial", value: helper.trustedPhone)) {
                Touch(label: t.named("call_name", helper.trustedName)) { openURL(url) }
            }
            again; Act(label: t["ask_question"], press: helper.talk); Act(label: t["something_else"], press: helper.stop)
        case "answer": say(s.say); Touch(label: t["ask_question"], mic: true, press: helper.talk); again; Act(label: t["close"], press: helper.stop)
        case "ask": say(s.say); Touch(label: t["reply"], mic: true, press: helper.talk); Act(label: t["type_instead"], press: helper.type); again; stop
        default:
            if s.careful {
                VStack(alignment: .leading, spacing: 4) { title(t["careful_title"]); say(s.say) }.padding(12).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.gold, in: .rect(cornerRadius: 12)).overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.ink, lineWidth: 2))
            } else { say(s.say) }
            if let w = s.type_text {
                Text(t["write_this"]).writing(19)
                Text(w).writing(22, heavy: true).textSelection(.enabled).padding(12).frame(maxWidth: .infinity, alignment: .leading).background(Color.soft, in: .rect(cornerRadius: 10))
            }
            if let o = s.open, let url = Helper.address(o) {
                Touch(label: o.what == "dial" ? t.named("call_name", o.value) : t.named("open_name", url.host() ?? o.value)) { helper.open(url) }
            } else { Act(label: t["next"], press: helper.did) }
            Act(label: t["not_there"], press: helper.notFound); again; Act(label: t["ask_question"], press: helper.talk)
            Share()
            stop
        }
    }

    private func title(_ s: String) -> some View { Text(s).writing(25, heavy: true).accessibilityAddTraits(.isHeader) }
    private func say(_ s: String) -> some View { Text(s).writing(22) }
    private var again: some View { Act(label: helper.words["say_again"], press: helper.sayAgain) }
    private var stop: some View { Act(label: helper.words["stop"], ink: .danger, press: helper.stop) }
}

/// Two ways to let Beside see: share the screen, or choose a picture of it.
struct Share: View {
    @Environment(Helper.self) private var helper
    @State private var item: PhotosPickerItem?
    var body: some View {
        let t = helper.words
        VStack(alignment: .leading, spacing: 10) {
            if helper.sharing {
                Text(t["sharing_now"]).writing(19, heavy: true)
                Act(label: t["share_stop"], ink: .danger, press: helper.stopSharing)
            } else {
                Text(t["share_title"]).writing(21, heavy: true).accessibilityAddTraits(.isHeader)
                Text(t["share_body"]).writing(19)
                // Only iOS's own button may start sharing. It lies, unseen, on top of ours.
                TouchLook(label: t["share_button"], symbol: "rectangle.on.rectangle").accessibilityHidden(true)
                    .overlay(BroadcastButton(label: t["share_button"]))
                PhotosPicker(selection: $item, matching: .screenshots) {
                    Text(t["pick_picture"]).writing(19, heavy: true).foregroundStyle(Color.line).frame(maxWidth: .infinity, minHeight: 56)
                        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Color.line, lineWidth: 2))
                }.onChange(of: item) { _, i in
                    Task { if let d = try? await i?.loadTransferable(type: Data.self), let p = Picture(shrinking: d) { helper.chosen = p; helper.talk() }; item = nil }
                }
            }
        }.padding(14).background(Color.soft, in: .rect(cornerRadius: 16))
    }
}

struct BroadcastButton: UIViewRepresentable {
    let label: String
    func makeUIView(context: Context) -> RPSystemBroadcastPickerView {
        let v = RPSystemBroadcastPickerView()
        v.preferredExtension = (Bundle.main.bundleIdentifier ?? "") + ".broadcast"
        v.showsMicrophoneButton = false
        return v
    }
    func updateUIView(_ v: RPSystemBroadcastPickerView, context: Context) {
        for b in v.subviews.compactMap({ $0 as? UIButton }) {
            b.setImage(nil, for: .normal); b.accessibilityLabel = label
            b.frame = v.bounds; b.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        }
    }
}

extension Picture {
    init?(shrinking d: Data) {
        guard let i = UIImage(data: d) else { return nil }
        let k = min(1, 1400 / max(i.size.width, i.size.height))
        let size = CGSize(width: (i.size.width * k).rounded(), height: (i.size.height * k).rounded())
        let format = UIGraphicsImageRendererFormat(); format.scale = 1; format.opaque = true
        let jpeg = UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.72) { _ in i.draw(in: CGRect(origin: .zero, size: size)) }
        self.init(jpeg: jpeg, width: Int(size.width), height: Int(size.height))
    }
}

struct SettingsPage: View {
    @Environment(Helper.self) private var helper
    let chooseLanguage: () -> Void, close: () -> Void
    @State private var half = false
    var body: some View {
        @Bindable var helper = helper
        let t = helper.words
        Text(t["settings"]).writing(25, heavy: true).accessibilityAddTraits(.isHeader)
        Act(label: t["language"], press: chooseLanguage)
        Text(t["text_size"]).writing(19)
        ForEach([(1.0, "text_normal"), (1.2, "text_large"), (1.45, "text_largest")], id: \.1) { s, k in
            Act(label: (helper.size == s ? "✓ " : "") + t[k]) { helper.size = s }.accessibilityLabel(t[k]).accessibilityAddTraits(helper.size == s ? .isSelected : [])
        }
        Toggle(isOn: $helper.readAloud) { Text(t["read_aloud"]).writing(19) }.tint(Color.line)
        Text(t["trusted_title"]).writing(23, heavy: true); Text(t["trusted_body"]).writing(19)
        field(t["trusted_name"], $helper.trustedName).textContentType(.name)
        field(t["trusted_phone"], $helper.trustedPhone).keyboardType(.phonePad)
        if half { Text(t["trusted_both"]).writing(19) }
        // Beside can only call with both.
        Touch(label: t["save"]) { half = helper.trustedName.isEmpty != helper.trustedPhone.isEmpty; if !half { close() } }
    }
    private func field(_ name: String, _ value: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(name).writing(19)
            TextField("", text: value).writing(21).padding(14).overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.line, lineWidth: 2)).accessibilityLabel(name)
        }
    }
}
