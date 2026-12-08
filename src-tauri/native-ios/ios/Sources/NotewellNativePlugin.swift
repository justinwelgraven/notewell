// Notewell's native iPhone frame (2026-12-08): a SwiftUI NavigationSplitView with the sidebar, the note list and
// the toolbars, around the page (the note editor). Using Apple's own split view, lists and toolbars means iOS
// lays them out itself — on iPhone Duo that includes the toolbars on the trailing edge (Apple HIG).
//
// The page stays the source of truth (notes, Dropbox sync, editor). It sends what the native views show with
// `update`, and gets every tap back as an "action" event (src/lib/nativeShell.ts).

import SwiftUI
import Tauri
import UIKit
import WebKit
import ObjectiveC

// MARK: - What the page sends

struct NoteRow: Decodable, Identifiable, Hashable {
  let id: String
  let title: String
  let snippet: String
  let meta: String
  let pinned: Bool
  let starred: Bool
  let thumb: String?
  let group: String
}

struct Place: Decodable, Identifiable, Hashable {
  let id: String
  let name: String
  let icon: String
  let count: Int
  let section: String
}

struct NoteInfo: Decodable, Equatable {
  let id: String
  let title: String
  let starred: Bool
  let pinned: Bool
  let trashed: Bool
}

/// What the cursor is in (the page sends it while a note is being edited), for the keyboard bar's menus.
struct FormatState: Decodable, Equatable {
  var bold = false
  var italic = false
  var underline = false
  var strike = false
  var highlight = false
  var task = false
  var bullet = false
  var ordered = false
  var inList = false
  var canUndo = false
  var canRedo = false
  /// 0 = body text, 1–3 = heading level
  var heading = 0
}

struct HapticArgs: Decodable {
  let style: String?
}

struct ShareArgs: Decodable {
  let title: String?
  let text: String
}

struct UpdateArgs: Decodable {
  let rows: [NoteRow]?
  let places: [Place]?
  let place: String?
  let listTitle: String?
  let selected: String?
  let open: Bool?
  let note: NoteInfo?
  let clearNote: Bool?
  let status: String?
  let theme: String?
  let format: FormatState?
}

// MARK: - Model

final class NativeModel: ObservableObject {
  @Published var rows: [NoteRow] = []
  @Published var places: [Place] = []
  @Published var place: String? = "all"
  @Published var listTitle = "Notes"
  @Published var selected: String? = nil
  @Published var note: NoteInfo? = nil
  @Published var search = ""
  @Published var status = ""
  /// "system" · "light" · "dark" (Notewell's own setting, shown in the sidebar's appearance menu)
  @Published var theme = "system"
  @Published var compactColumn: NavigationSplitViewColumn = .content
  @Published var columns: NavigationSplitViewVisibility = .doubleColumn
  /// True while applying an update from the page, so the change isn't sent straight back.
  var fromPage = false
  var send: (String, JSObject) -> Void = { _, _ in }

  var groups: [(String, [NoteRow])] {
    var out: [(String, [NoteRow])] = []
    for r in rows {
      if let i = out.firstIndex(where: { $0.0 == r.group }) {
        out[i].1.append(r)
      } else {
        out.append((r.group, [r]))
      }
    }
    return out
  }

  var sections: [(String, [Place])] {
    var out: [(String, [Place])] = []
    for p in places {
      if let i = out.firstIndex(where: { $0.0 == p.section }) {
        out[i].1.append(p)
      } else {
        out.append((p.section, [p]))
      }
    }
    return out
  }
}

let notewellTeal = Color(red: 0.06, green: 0.54, blue: 0.53)

/// The note page's background (styles.css: light #ffffff, dark #151517), so everything around the note — the toolbar
/// column on iPhone Duo, the strips above/below, behind the keyboard's corners — reads as one surface.
let noteBackgroundUI = UIColor { traits in
  traits.userInterfaceStyle == .dark
    ? UIColor(red: 0x15 / 255.0, green: 0x15 / 255.0, blue: 0x17 / 255.0, alpha: 1)
    : .white
}
let noteBackground = Color(uiColor: noteBackgroundUI)

// MARK: - The page, hosted in SwiftUI

/// Owns the web view. When the editor column isn't on screen (iPhone showing the list), the web view waits in a
/// tiny "keeper" view so it stays in the window and keeps running (sync, list updates).
final class WebHost {
  let webview: WKWebView
  let keeper = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))

  init(webview: WKWebView) {
    self.webview = webview
    keeper.alpha = 0.02
    keeper.isUserInteractionEnabled = false
  }

  func place(in container: UIView) {
    if webview.superview !== container {
      webview.removeFromSuperview()
      webview.frame = container.bounds
      webview.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      container.addSubview(webview)
    }
  }

  func park() {
    // A hidden page must not keep (or later pop up) the keyboard over the note list / search field.
    webview.endEditing(true)
    webview.evaluateJavaScript("document.activeElement && document.activeElement.blur && document.activeElement.blur()")
    place(in: keeper)
  }
}

struct KeeperView: UIViewRepresentable {
  let host: WebHost
  func makeUIView(context: Context) -> UIView {
    if host.webview.superview == nil { host.park() }
    return host.keeper
  }
  func updateUIView(_ uiView: UIView, context: Context) {}
}

struct EditorView: UIViewRepresentable {
  let host: WebHost

  final class Coordinator {
    let host: WebHost
    init(host: WebHost) { self.host = host }
  }

  func makeCoordinator() -> Coordinator { Coordinator(host: host) }

  func makeUIView(context: Context) -> UIView {
    let container = UIView()
    container.backgroundColor = .systemBackground
    host.place(in: container)
    return container
  }

  func updateUIView(_ uiView: UIView, context: Context) {
    host.place(in: uiView)
  }

  static func dismantleUIView(_ uiView: UIView, coordinator: Coordinator) {
    if coordinator.host.webview.superview === uiView {
      coordinator.host.park()
    }
  }
}

// MARK: - Views

struct SidebarView: View {
  @ObservedObject var model: NativeModel

  var body: some View {
    List(selection: $model.place) {
      ForEach(model.sections, id: \.0) { section in
        Section(section.0) {
          ForEach(section.1) { p in
            if p.id.hasPrefix("tool:") {
              Button {
                model.send("tool", ["id": p.id])
              } label: {
                Label(p.name, systemImage: p.icon)
              }
            } else {
              Label(p.name, systemImage: p.icon)
                .badge(p.count)
                .tag(Optional(p.id))
            }
          }
        }
      }
    }
    .listStyle(.sidebar)
    .navigationTitle("Notewell")
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Menu {
          Picker("Appearance", selection: Binding(
            get: { model.theme },
            set: { value in
              model.theme = value
              model.send("theme", ["text": value])
            })
          ) {
            Label("System", systemImage: "circle.lefthalf.filled").tag("system")
            Label("Light", systemImage: "sun.max").tag("light")
            Label("Dark", systemImage: "moon").tag("dark")
          }
        } label: {
          Label("Appearance", systemImage: model.theme == "light" ? "sun.max" : model.theme == "dark" ? "moon" : "circle.lefthalf.filled")
        }
      }
      ToolbarItem(placement: .primaryAction) {
        Button {
          model.send("settings", [:])
        } label: {
          Label("Settings", systemImage: "gearshape")
        }
      }
    }
    .onChange(of: model.place) { value in
      if !model.fromPage, let value = value { model.send("place", ["id": value]) }
    }
  }
}

struct NoteRowView: View {
  let row: NoteRow

  var body: some View {
    HStack(alignment: .center, spacing: 12) {
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 4) {
          if row.pinned { Image(systemName: "pin.fill").font(.caption2).foregroundStyle(notewellTeal) }
          if row.starred { Image(systemName: "star.fill").font(.caption2).foregroundStyle(.yellow) }
          Text(row.title).font(.headline).lineLimit(1)
        }
        Text(row.snippet.isEmpty ? "No additional text" : row.snippet)
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .lineLimit(2, reservesSpace: true)
        Text(row.meta).font(.caption).foregroundStyle(.tertiary).lineLimit(1)
      }
      if let thumb = row.thumb, let url = URL(string: thumb) {
        AsyncImage(url: url) { image in
          image.resizable().scaledToFill()
        } placeholder: {
          Color.secondary.opacity(0.15)
        }
        .frame(width: 56, height: 56)
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
      }
    }
    .padding(.vertical, 2)
  }
}

struct NotesListView: View {
  @ObservedObject var model: NativeModel

  var body: some View {
    List(selection: $model.selected) {
      ForEach(model.groups, id: \.0) { group in
        Section(group.0) {
          ForEach(group.1) { row in
            NoteRowView(row: row)
              .tag(Optional(row.id))
              // Like Notes: swipe right to pin, swipe left to delete (a full swipe does it at once).
              .swipeActions(edge: .leading, allowsFullSwipe: true) {
                Button {
                  model.send("pin", ["id": row.id])
                } label: {
                  Label(row.pinned ? "Unpin" : "Pin", systemImage: row.pinned ? "pin.slash.fill" : "pin.fill")
                }
                .tint(.orange)
              }
              .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                Button(role: .destructive) {
                  model.send("trash", ["id": row.id])
                } label: {
                  Label("Delete", systemImage: "trash.fill")
                }
                Button {
                  model.send("star", ["id": row.id])
                } label: {
                  Label(row.starred ? "Unstar" : "Star", systemImage: row.starred ? "star.slash.fill" : "star.fill")
                }
                .tint(.yellow)
              }
              .contextMenu {
                Button {
                  model.send("star", ["id": row.id])
                } label: {
                  Label(row.starred ? "Remove from Shortcuts" : "Add to Shortcuts", systemImage: row.starred ? "star.slash" : "star")
                }
                Button {
                  model.send("pin", ["id": row.id])
                } label: {
                  Label(row.pinned ? "Unpin" : "Pin to Top", systemImage: row.pinned ? "pin.slash" : "pin")
                }
                Button {
                  model.send("duplicate", ["id": row.id])
                } label: {
                  Label("Duplicate", systemImage: "plus.square.on.square")
                }
                Button(role: .destructive) {
                  model.send("trash", ["id": row.id])
                } label: {
                  Label("Move to Trash", systemImage: "trash")
                }
              }
          }
        }
      }
    }
    .listStyle(.insetGrouped)
    .scrollDismissesKeyboard(.immediately)
    .navigationTitle(model.listTitle)
    .searchable(text: $model.search, prompt: "Search")
    .refreshable { model.send("sync", [:]) }
    .overlay {
      if model.rows.isEmpty {
        if model.search.isEmpty {
          ContentUnavailableView("No Notes", systemImage: "note.text", description: Text("Tap the pencil to write one."))
        } else {
          ContentUnavailableView.search(text: model.search)
        }
      }
    }
    .toolbar {
      ToolbarItemGroup(placement: .bottomBar) {
        Spacer()
        // Only while there is something to say (syncing, offline, a problem): iOS draws a bubble around it.
        if !model.status.isEmpty {
          Text(model.status).font(.footnote).foregroundStyle(.secondary)
          Spacer()
        }
        Button {
          model.send("new", [:])
        } label: {
          Label("New Note", systemImage: "square.and.pencil")
        }
      }
    }
    .onChange(of: model.selected) { value in
      if !model.fromPage { model.send("select", ["id": value ?? ""]) }
    }
    .onChange(of: model.search) { value in
      if !model.fromPage { model.send("search", ["text": value]) }
    }
  }
}

struct EditorColumn: View {
  @ObservedObject var model: NativeModel
  let host: WebHost

  var body: some View {
    EditorView(host: host)
      .background(noteBackground.ignoresSafeArea())
      .toolbarBackground(noteBackground, for: .navigationBar, .bottomBar)
      // Edge to edge top and bottom (the page pads itself with the safe-area insets); the side with the
      // toolbar column (iPhone Duo) stays clear.
      .ignoresSafeArea(.container, edges: .vertical)
      .ignoresSafeArea(.keyboard)
      .navigationTitle("")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if let note = model.note, !note.trashed {
          ToolbarItemGroup(placement: .primaryAction) {
            Button {
              model.send("star", ["id": note.id])
            } label: {
              Label(note.starred ? "Remove from Shortcuts" : "Add to Shortcuts", systemImage: note.starred ? "star.fill" : "star")
            }
            Button {
              model.send("share", ["id": note.id])
            } label: {
              Label("Share", systemImage: "square.and.arrow.up")
            }
            Menu {
              Button {
                model.send("pin", ["id": note.id])
              } label: {
                Label(note.pinned ? "Unpin" : "Pin to Top", systemImage: note.pinned ? "pin.slash" : "pin")
              }
              Button {
                model.send("reminder", ["id": note.id])
              } label: {
                Label("Reminder…", systemImage: "bell")
              }
              Button {
                model.send("duplicate", ["id": note.id])
              } label: {
                Label("Duplicate", systemImage: "plus.square.on.square")
              }
              Button {
                model.send("template", ["id": note.id])
              } label: {
                Label("Save as Template", systemImage: "doc.badge.plus")
              }
              Button {
                model.send("history", ["id": note.id])
              } label: {
                Label("Version History", systemImage: "clock.arrow.circlepath")
              }
              Divider()
              Button(role: .destructive) {
                model.send("trash", ["id": note.id])
              } label: {
                Label("Move to Trash", systemImage: "trash")
              }
            } label: {
              Label("More", systemImage: "ellipsis.circle")
            }
          }
          ToolbarItemGroup(placement: .bottomBar) {
            Button {
              model.send("checklist", [:])
            } label: {
              Label("Checklist", systemImage: "checklist")
            }
            Spacer()
            Button {
              model.send("textStyle", [:])
            } label: {
              Label("Text Style", systemImage: "textformat")
            }
            Spacer()
            // The page shows the attach menu itself: iOS only opens its file pickers after a tap in the page.
            Button {
              model.send("attach", [:])
            } label: {
              Label("Attach", systemImage: "paperclip")
            }
            Spacer()
            Button {
              model.send("tags", [:])
            } label: {
              Label("Tags", systemImage: "tag")
            }
            Spacer()
            Button {
              model.send("new", [:])
            } label: {
              Label("New Note", systemImage: "square.and.pencil")
            }
          }
        } else if let note = model.note, note.trashed {
          ToolbarItemGroup(placement: .primaryAction) {
            Button {
              model.send("restore", ["id": note.id])
            } label: {
              Label("Restore", systemImage: "arrow.uturn.backward")
            }
          }
        }
      }
  }
}

struct NativeShell: View {
  @ObservedObject var model: NativeModel
  let host: WebHost

  var body: some View {
    ZStack(alignment: .topLeading) {
      KeeperView(host: host).frame(width: 1, height: 1)
      split
    }
    .tint(notewellTeal)
  }

  var split: some View {
    NavigationSplitView(columnVisibility: $model.columns, preferredCompactColumn: $model.compactColumn) {
      SidebarView(model: model)
    } content: {
      NotesListView(model: model)
    } detail: {
      EditorColumn(model: model, host: host)
    }
  }
}

// MARK: - Keyboard bar

/// The formatting bar above the keyboard, as a system toolbar (like Notes): checklist, text style and list menus,
/// attach, undo / redo, hide keyboard. It's the web view's input accessory view, so iOS places and animates it with
/// the keyboard (iPhone Duo, floating keyboard, hardware keyboard: all handled by iOS).
final class KeyboardBar {
  weak var model: NativeModel?
  weak var webview: WKWebView?
  var format = FormatState() { didSet { if format != oldValue { refresh() } } }
  private var checklistItem: UIBarButtonItem?
  private var undoItem: UIBarButtonItem?
  private var redoItem: UIBarButtonItem?
  private let tick = UISelectionFeedbackGenerator()

  lazy var toolbar: UIToolbar = build()
  /// The accessory view: the toolbar with breathing room below it, so its buttons don't sit on the keyboard.
  lazy var accessory: UIView = {
    let gap: CGFloat = 10
    let view = UIView(frame: CGRect(x: 0, y: 0, width: 390, height: 48 + gap))
    view.autoresizingMask = [.flexibleWidth]
    view.backgroundColor = .clear
    let bar = toolbar
    bar.frame = CGRect(x: 0, y: 0, width: view.bounds.width, height: 48)
    bar.autoresizingMask = [.flexibleWidth]
    view.addSubview(bar)
    return view
  }()

  private func send(_ kind: String) {
    tick.selectionChanged()
    model?.send("fmt", ["kind": kind])
  }

  private func button(_ symbol: String, _ label: String, _ kind: String) -> UIBarButtonItem {
    let item = UIBarButtonItem(
      title: label, image: UIImage(systemName: symbol),
      primaryAction: UIAction(title: label, image: UIImage(systemName: symbol)) { [weak self] _ in self?.send(kind) })
    item.accessibilityLabel = label
    return item
  }

  private func toggle(_ title: String, _ symbol: String, _ on: Bool, _ kind: String, disabled: Bool = false) -> UIAction {
    let a = UIAction(title: title, image: UIImage(systemName: symbol), state: on ? .on : .off) { [weak self] _ in
      self?.send(kind)
    }
    if disabled { a.attributes = .disabled }
    return a
  }

  private func styleMenu() -> [UIMenuElement] {
    let f = format
    let marks = UIMenu(title: "", options: .displayInline, children: [
      toggle("Bold", "bold", f.bold, "bold"),
      toggle("Italic", "italic", f.italic, "italic"),
      toggle("Underline", "underline", f.underline, "underline"),
      toggle("Strikethrough", "strikethrough", f.strike, "strike"),
    ])
    marks.preferredElementSize = .small
    let blocks = UIMenu(title: "", options: .displayInline, children: [
      toggle("Title", "textformat.size.larger", f.heading == 1, "h1"),
      toggle("Heading", "textformat.size", f.heading == 2, "h2"),
      toggle("Subheading", "textformat.size.smaller", f.heading == 3, "h3"),
      toggle("Body", "text.alignleft", f.heading == 0 && !f.inList, "body"),
    ])
    let extra = UIMenu(title: "", options: .displayInline, children: [
      toggle("Highlight", "highlighter", f.highlight, "highlight")
    ])
    return [marks, blocks, extra]
  }

  private func listMenu() -> [UIMenuElement] {
    let f = format
    let kinds = UIMenu(title: "", options: .displayInline, children: [
      toggle("Checklist", "checklist", f.task, "task"),
      toggle("Bulleted List", "list.bullet", f.bullet, "bullet"),
      toggle("Numbered List", "list.number", f.ordered, "ordered"),
    ])
    let indent = UIMenu(title: "", options: .displayInline, children: [
      toggle("Indent", "increase.indent", false, "indent", disabled: !f.inList),
      toggle("Outdent", "decrease.indent", false, "outdent", disabled: !f.inList),
    ])
    return [kinds, indent]
  }

  private func build() -> UIToolbar {
    let bar = UIToolbar(frame: CGRect(x: 0, y: 0, width: 390, height: 44))
    bar.autoresizingMask = [.flexibleWidth]
    bar.tintColor = UIColor(red: 0.06, green: 0.54, blue: 0.53, alpha: 1)
    // No bar of its own: just the buttons, floating over the note (the gap below shows the note, not a strip).
    bar.setBackgroundImage(UIImage(), forToolbarPosition: .any, barMetrics: .default)
    bar.setShadowImage(UIImage(), forToolbarPosition: .any)

    let checklist = button("checklist", "Checklist", "task")
    let style = UIBarButtonItem(
      title: "Text Style", image: UIImage(systemName: "textformat"),
      menu: UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in done(self?.styleMenu() ?? []) }]))
    let lists = UIBarButtonItem(
      title: "Lists", image: UIImage(systemName: "list.bullet"),
      menu: UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in done(self?.listMenu() ?? []) }]))
    let attach = UIBarButtonItem(
      title: "Attach", image: UIImage(systemName: "paperclip"),
      primaryAction: UIAction(title: "Attach") { [weak self] _ in self?.model?.send("attach", [:]) })
    let undo = button("arrow.uturn.backward", "Undo", "undo")
    let redo = button("arrow.uturn.forward", "Redo", "redo")
    let hide = UIBarButtonItem(
      title: "Hide Keyboard", image: UIImage(systemName: "keyboard.chevron.compact.down"),
      primaryAction: UIAction(title: "Hide Keyboard") { [weak self] _ in self?.webview?.endEditing(true) })
    checklistItem = checklist
    undoItem = undo
    redoItem = redo
    bar.items = [
      checklist, .flexibleSpace(), style, .flexibleSpace(), lists, .flexibleSpace(), attach, .flexibleSpace(),
      undo, .flexibleSpace(), redo, .flexibleSpace(), hide,
    ]
    refresh(bar)
    return bar
  }

  private func refresh(_ bar: UIToolbar? = nil) {
    checklistItem?.isSelected = format.task
    undoItem?.isEnabled = format.canUndo
    redoItem?.isEnabled = format.canRedo
  }

  /// Makes this bar the web view's input accessory (the Rust side had set it to none, removing iOS's ↑ ↓ ✓ bar).
  func install() {
    guard let webview = webview,
      let content = webview.scrollView.subviews.first(where: { String(describing: type(of: $0)).hasPrefix("WKContent") }),
      let cls = object_getClass(content)
    else { return }
    let bar = accessory
    let block: @convention(block) (AnyObject) -> UIView? = { _ in bar }
    let imp = imp_implementationWithBlock(unsafeBitCast(block, to: AnyObject.self))
    // Replace on the content view's own class only (never on UIResponder: other text fields keep theirs).
    class_replaceMethod(cls, #selector(getter: UIResponder.inputAccessoryView), imp, "@@:")
    content.reloadInputViews()
  }
}

// MARK: - Plugin

class NotewellNativePlugin: Plugin {
  let model = NativeModel()
  let keyboardBar = KeyboardBar()
  private let thump = UIImpactFeedbackGenerator(style: .light)
  weak var webview: WKWebView?
  var installed = false
  /// The window's original root (the plain web view controller), kept alive while the frame is shown.
  var previousRoot: UIViewController?

  @objc public override func load(webview: WKWebView) {
    self.webview = webview
    model.send = { [weak self] type, data in
      // A light tap for actions that change a note (like Notes / Reminders).
      if ["star", "pin", "trash", "restore", "duplicate", "new"].contains(type) { self?.thump.impactOccurred() }
      var payload = data
      payload["type"] = type
      self?.trigger("action", data: payload)
      // Settings and the saved-links screens are shown by the page: on iPhone, go to the page's column.
      if type == "settings" || type == "tool" || type == "attach" || type == "tags" || type == "textStyle" {
        self?.model.compactColumn = .detail
      }
    }
  }

  /// The page asks for the native frame once it's ready to drive it.
  @objc public func start(_ invoke: Invoke) {
    DispatchQueue.main.async {
      if self.install() {
        invoke.resolve(["native": true])
      } else {
        invoke.reject("The native frame couldn't be set up")
      }
    }
  }

  @objc public func update(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(UpdateArgs.self)
    DispatchQueue.main.async { self.apply(args) }
    invoke.resolve()
  }

  /// A haptic from the page (ticking a checklist item, …): "light" · "selection" · "success".
  @objc public func haptic(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(HapticArgs.self)
    DispatchQueue.main.async {
      switch args.style ?? "light" {
      case "selection": UISelectionFeedbackGenerator().selectionChanged()
      case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
      default: self.thump.impactOccurred()
      }
    }
    invoke.resolve()
  }

  /// The system share sheet with the note as text (the page can't open it without a tap of its own).
  @objc public func share(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ShareArgs.self)
    DispatchQueue.main.async {
      guard let root = self.manager.viewController else { return invoke.reject("No window") }
      var top = root
      while let presented = top.presentedViewController { top = presented }
      let sheet = UIActivityViewController(activityItems: [args.text], applicationActivities: nil)
      if let pop = sheet.popoverPresentationController {
        pop.sourceView = top.view
        pop.sourceRect = CGRect(x: top.view.bounds.maxX - 40, y: 40, width: 1, height: 1)
      }
      top.present(sheet, animated: true)
      invoke.resolve()
    }
  }

  private func apply(_ a: UpdateArgs) {
    model.fromPage = true
    if let rows = a.rows { model.rows = rows }
    if let places = a.places { model.places = places }
    if let place = a.place, model.place != place { model.place = place }
    if let title = a.listTitle { model.listTitle = title }
    if let status = a.status { model.status = status }
    if let theme = a.theme, model.theme != theme { model.theme = theme }
    if let format = a.format { keyboardBar.format = format }
    if a.clearNote == true {
      model.note = nil
    } else if let note = a.note {
      model.note = note
    }
    if let selected = a.selected {
      let value: String? = selected.isEmpty ? nil : selected
      if model.selected != value { model.selected = value }
      if a.open == true, value != nil { model.compactColumn = .detail }
    }
    DispatchQueue.main.async { self.model.fromPage = false }
  }

  private func install() -> Bool {
    if installed { return true }
    guard let webview = webview else { return false }
    let window =
      webview.window
      ?? UIApplication.shared.connectedScenes
      .compactMap { ($0 as? UIWindowScene)?.keyWindow }
      .first
    guard let window = window else { return false }
    let host = WebHost(webview: webview)
    let controller = UIHostingController(rootView: NativeShell(model: model, host: host))
    controller.view.backgroundColor = noteBackgroundUI
    window.backgroundColor = noteBackgroundUI
    previousRoot = window.rootViewController
    window.rootViewController = controller
    manager.viewController = controller
    keyboardBar.model = model
    keyboardBar.webview = webview
    keyboardBar.install()
    installed = true
    return true
  }
}

@_cdecl("init_plugin_notewell_native")
public func initPlugin() -> Plugin {
  return NotewellNativePlugin()
}
