// "Notewell" in the iPhone share sheet (Safari, Edge, any app that shares a link): saves the page as a note in
// "Unread". The extension doesn't store anything itself (that would need an App Group, unclear with AltStore's free
// signing): it opens Notewell with notewell://save?url=…&title=…, and the app makes the note (src/lib/unread.ts).
//
// Added to the Xcode project by scripts/add-ios-widgets.rb in the iOS workflow (the project is generated in CI).

import ObjectiveC
import UIKit
import UniformTypeIdentifiers

@objc(ShareViewController)
class ShareViewController: UIViewController {
  private var handled = false

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    guard !handled else { return }
    handled = true
    Task { await handle() }
  }

  /// Percent-encodes everything but letters, digits and -._~ (so a page's own ? & = survive as one value).
  private static func encode(_ text: String) -> String {
    var allowed = CharacterSet.alphanumerics
    allowed.insert(charactersIn: "-._~")
    return text.addingPercentEncoding(withAllowedCharacters: allowed) ?? text
  }

  @MainActor
  private func handle() async {
    var page: URL?
    var title: String?
    for item in extensionContext?.inputItems as? [NSExtensionItem] ?? [] {
      if title == nil, let text = item.attributedContentText?.string.trimmingCharacters(in: .whitespacesAndNewlines),
        !text.isEmpty, !text.hasPrefix("http")
      {
        title = text
      }
      for provider in item.attachments ?? [] where page == nil {
        if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
          let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) as? URL,
          url.scheme?.hasPrefix("http") == true
        {
          page = url
        } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
          let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) as? String,
          let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
          url.scheme?.hasPrefix("http") == true
        {
          page = url
        }
      }
    }
    guard let page else { return finish() }
    var link = "notewell://save?url=" + ShareViewController.encode(page.absoluteString)
    if let title { link += "&title=" + ShareViewController.encode(title) }
    if let url = URL(string: link) { openNotewell(url) }
    finish()
  }

  /// Extensions can't open apps directly, and Xcode 27 insists extensions are built extension-only (no
  /// UIApplication.open). The responder chain still leads to the application object; its
  /// openURL:options:completionHandler: is called through the Objective-C runtime.
  private func openNotewell(_ url: URL) {
    guard let appClass = NSClassFromString("UIApplication") else { return }
    let sel = NSSelectorFromString("openURL:options:completionHandler:")
    var responder: UIResponder? = self
    while let current = responder {
      if current.isKind(of: appClass), let method = class_getInstanceMethod(type(of: current), sel) {
        typealias OpenFn = @convention(c) (AnyObject, Selector, NSURL, NSDictionary, AnyObject?) -> Void
        let open = unsafeBitCast(method_getImplementation(method), to: OpenFn.self)
        open(current, sel, url as NSURL, NSDictionary(), nil)
        return
      }
      responder = current.next
    }
  }

  private func finish() {
    extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
  }
}
