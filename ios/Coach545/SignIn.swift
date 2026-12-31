// Google does not allow sign-in inside a web view, so it happens in Apple's sign-in sheet and the result is handed
// back to the page. Supabase must list coach545://auth among its allowed redirect addresses.
import AuthenticationServices
import WebKit

@MainActor
final class SignIn: NSObject, WKScriptMessageHandlerWithReply, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard let text = message.body as? String, let url = URL(string: text), url.scheme == "https" else {
            return (nil, "Not a sign-in address.")
        }
        return await withCheckedContinuation { done in
            let session = ASWebAuthenticationSession(url: url, callback: .customScheme("coach545")) { back, _ in
                if let back { done.resume(returning: (back.absoluteString, nil)) }
                else { done.resume(returning: (nil, "Sign-in was cancelled.")) }
            }
            session.presentationContextProvider = self
            self.session = session
            if !session.start() { done.resume(returning: (nil, "Could not open the sign-in sheet.")) }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first!
        return scene.keyWindow ?? ASPresentationAnchor(windowScene: scene)
    }
}
