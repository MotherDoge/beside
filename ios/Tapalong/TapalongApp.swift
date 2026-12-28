import SwiftUI

@main struct TapalongApp: App {
    @State private var helper = Helper()
    @Environment(\.scenePhase) private var phase
    var body: some Scene {
        WindowGroup { Root().environment(helper).preferredColorScheme(.light) }
            .onChange(of: phase, initial: true) { _, now in
                if now == .active { helper.opened() } else if now == .background { helper.left() }
            }
    }
}
