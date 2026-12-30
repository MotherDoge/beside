import SwiftUI

/// Terracotta means "touch this", and is used for nothing else.
extension Color {
    static let touch = Color(red: 0.820, green: 0.561, blue: 0.467)
    static let line = Color(red: 0.541, green: 0.290, blue: 0.188)
    static let soft = Color(red: 0.976, green: 0.898, blue: 0.851)
    static let ink = Color(red: 0.227, green: 0.180, blue: 0.165)
    static let danger = Color(red: 0.659, green: 0.118, blue: 0.082)
    static let gold = Color(red: 0.949, green: 0.875, blue: 0.655)
}

struct Writing: ViewModifier {
    @Environment(Helper.self) private var helper
    @ScaledMetric(relativeTo: .body) private var one: CGFloat = 1
    let size: CGFloat, heavy: Bool
    func body(content: Content) -> some View {
        // The person's choice on top of the phone's, but never so big that a word doesn't fit.
        content.font(.custom(heavy ? "AtkinsonHyperlegibleNext-Bold" : "AtkinsonHyperlegibleNext-Regular", fixedSize: size * min(max(one * helper.size, 1), 1.9)))
            .lineSpacing(size * 0.15).fixedSize(horizontal: false, vertical: true)
    }
}
extension View {
    func writing(_ size: CGFloat, heavy: Bool = false) -> some View { modifier(Writing(size: size, heavy: heavy)) }
}

struct Act: View {
    let label: String; var ink = Color.line; let press: () -> Void
    var body: some View {
        Button(action: press) {
            Text(label).writing(19, heavy: true).foregroundStyle(ink).multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, minHeight: 56).padding(.horizontal, 12).padding(.vertical, 4)
                .background(.white, in: .rect(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(ink, lineWidth: 2))
        }.buttonStyle(.plain)
    }
}

struct Touch: View {
    let label: String; var mic = false; let press: () -> Void
    var body: some View {
        Button(action: press) { TouchLook(label: label, symbol: mic ? "mic.fill" : nil) }.buttonStyle(.plain)
    }
}
/// The look on its own, for controls that iOS insists on drawing itself.
struct TouchLook: View {
    let label: String; var symbol: String?
    var body: some View {
        VStack(spacing: 4) {
            if let symbol { Image(systemName: symbol).font(.system(size: 38, weight: .bold)).accessibilityHidden(true) }
            Text(label).writing(23, heavy: true).multilineTextAlignment(.center)
        }.foregroundStyle(Color.ink).padding(12).frame(maxWidth: .infinity, minHeight: symbol == nil ? 76 : 124)
            .background(Color.touch, in: .rect(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Color.ink, lineWidth: 3))
    }
}

/// Waiting and listening: one slow circle.
struct Pulse: View {
    var level: Float?
    @State private var small = false
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View {
        Circle().strokeBorder(Color.line, lineWidth: 11).frame(width: 110, height: 110)
            .scaleEffect(level.map { 0.72 + CGFloat($0) * 0.28 } ?? (small ? 0.8 : 1))
            .animation(level == nil ? .easeInOut(duration: 1.2).repeatForever() : .linear(duration: 0.12), value: level == nil ? AnyHashable(small) : AnyHashable(level))
            .onAppear { if level == nil && !still { small = true } }
            .frame(maxWidth: .infinity).padding(.vertical, 8).accessibilityHidden(true)
    }
}
