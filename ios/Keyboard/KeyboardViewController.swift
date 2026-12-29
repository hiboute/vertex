import SwiftUI
import UIKit

/// The Vertex keyboard: letter keys with a row of writing actions above them (fix, improve,
/// rewrite, tone, fluent English, translate, ask Vertex, dictate), answered by the Writing help
/// plugin of the person's Vertex server with the sign-in the app hands over (KeyboardLink).
final class KeyboardViewController: UIInputViewController {
    private let model = KeyboardModel()
    private var host: UIHostingController<KeyboardView>?
    private var height: NSLayoutConstraint?

    override func viewDidLoad() {
        super.viewDidLoad()
        model.controller = self
        let host = UIHostingController(rootView: KeyboardView(model: model))
        host.view.backgroundColor = .clear
        host.view.translatesAutoresizingMaskIntoConstraints = false
        addChild(host)
        view.addSubview(host.view)
        NSLayoutConstraint.activate([
            host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            host.view.topAnchor.constraint(equalTo: view.topAnchor),
            host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        host.didMove(toParent: self)
        self.host = host
        let h = view.heightAnchor.constraint(equalToConstant: KeyboardView.height)
        h.priority = .defaultHigh
        h.isActive = true
        height = h
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        refresh()
        model.insertDictation()
    }

    override func textDidChange(_ textInput: UITextInput?) {
        super.textDidChange(textInput)
        refresh()
    }

    private func refresh() {
        model.needsGlobe = needsInputModeSwitchKey
        model.hasFullAccess = hasFullAccess
        model.returnTitle = Self.title(of: textDocumentProxy.returnKeyType)
        if model.panel == .keys { model.autoCapitalize() }
    }

    private static func title(of type: UIReturnKeyType?) -> String {
        switch type {
        case .go: "go"
        case .search, .google, .yahoo: "search"
        case .send: "send"
        case .done: "done"
        case .next: "next"
        case .join: "join"
        case .route: "route"
        case .continue: "continue"
        default: "return"
        }
    }

    /// Open the Vertex app (dictation, sign-in). A keyboard has no `UIApplication.shared`: the
    /// application object is found up the responder chain.
    func openApp(_ address: String) {
        guard let url = URL(string: address) else { return }
        var responder: UIResponder? = self
        let selector = NSSelectorFromString("openURL:options:completionHandler:")
        while let r = responder {
            if r.isKind(of: UIApplication.self), r.responds(to: selector) {
                typealias Open = @convention(c) (NSObject, Selector, NSURL, NSDictionary, Any?) -> Void
                let open = unsafeBitCast(r.method(for: selector), to: Open.self)
                open(r, selector, url as NSURL, NSDictionary(), nil)
                return
            }
            responder = r.next
        }
    }
}
