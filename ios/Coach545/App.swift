// 545 Coach on iPhone: the same web app, carried inside the app, with the two things a web view cannot do for itself:
// Bluetooth to the camera trainer (Trainer.swift) and Google sign-in (SignIn.swift).
import SwiftUI

@main
struct Coach545App: App {
    var body: some Scene {
        WindowGroup {
            WebApp()
                .ignoresSafeArea(.container, edges: .bottom)        // the page leaves its own room for the home bar
                .background(Color(uiColor: .systemBackground))
        }
    }
}
