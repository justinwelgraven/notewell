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
import PhotosUI
import UniformTypeIdentifiers
import UserNotifications
import WidgetKit

// MARK: - What the page sends

struct NoteRow: Decodable, Identifiable, Hashable {
  let id: String
  let title: String
  let snippet: String
  let meta: String
  var pinned: Bool
  var starred: Bool
  let thumb: String?
  let group: String
}

/// A short notice at the bottom ("Moved to Trash" + Undo). `key` is new for every notice.
struct ToastInfo: Decodable, Equatable {
  let text: String
  let action: String
  let key: Double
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
  var tags: [String]? = nil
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
  /// The text at the cursor has a colour of its own.
  var color = false
  /// The cursor is in the note's text (not the title or a tag field): the bar's buttons work only there.
  var editing = false
}

/// Settings the native Settings screen shows (the rest stays in the page's settings: Dropbox, Raindrop, backups).
struct SettingsState: Decodable, Equatable {
  var checkedToBottom = false
  var waCopy = true
  var sync = ""
  var dropbox = false
  var build = ""
}

struct HapticArgs: Decodable {
  let style: String?
}

struct ShareArgs: Decodable {
  let title: String?
  let text: String
}

struct UpcomingReminder: Decodable {
  let id: String
  let title: String
  /// Milliseconds since 1970.
  let at: Double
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
  let accent: String?
  let format: FormatState?
  let settings: SettingsState?
  /// Open the note list's search field (quick action / widget "Search").
  let focusSearch: Bool?
  /// A notice to show (empty text = none).
  let toast: ToastInfo?
  /// What the "Latest notes" widget shows (JSON, see widgets/NotewellWidgets.swift WidgetData).
  let widgetJson: String?
  /// Upcoming reminders, shown by iOS as notifications (also when Notewell is closed).
  let reminders: [UpcomingReminder]?
  /// Show the note list (the widget's "Notewell" tile).
  let showList: Bool?
}

/// Hands the widgets their data through the shared App Group (AltStore's real group id is in ALTAppGroups), then has
/// iOS redraw them. Without the group this writes to the app's own settings and the widgets just show no notes.
func writeWidgetData(_ json: String) {
  let groups = Bundle.main.object(forInfoDictionaryKey: "ALTAppGroups") as? [String] ?? []
  guard let defaults = UserDefaults(suiteName: groups.first ?? "group.com.notewell.desktop") else { return }
  defaults.set(Data(json.utf8), forKey: "widget")
  WidgetCenter.shared.reloadAllTimelines()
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
  /// "teal" · "green" · "harbour" · "pine" (accent of the note page; prefs.ts ACCENTS)
  @Published var accent = "teal"
  @Published var compactColumn: NavigationSplitViewColumn = .content
  @Published var showTags = false
  @Published var showSettings = false
  /// The list's search field is active (a "Search" quick action / widget opens it).
  @Published var searching = false
  @Published var toast: ToastInfo? = nil

  /// Swipe / menu actions change the row at once (with animation), instead of waiting for the page's next list.
  func act(_ type: String, _ id: String) {
    withAnimation(.snappy) {
      if let i = rows.firstIndex(where: { $0.id == id }) {
        switch type {
        case "trash": rows.remove(at: i)
        case "star": rows[i].starred.toggle()
        case "pin": rows[i].pinned.toggle()
        default: break
        }
      }
    }
    send(type, ["id": id])
  }
  @Published var settings = SettingsState()
  @Published var columns: NavigationSplitViewVisibility = .doubleColumn
  /// True while applying an update from the page, so the change isn't sent straight back.
  var fromPage = false
  /// iPhone width (one column at a time): there, selecting a list row IS opening the note.
  var isCompact = true
  var send: (String, JSObject) -> Void = { _, _ in }
  /// Opens a native picker: "photos" · "camera" · "files" · "audio" · "link"
  var attach: (String) -> Void = { _ in }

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

/// Accent of the native frame: the text colour (Justin, 2026-12-08: no green accents in the iPhone app's controls).
let notewellTeal = Color.primary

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

/// A sidebar row: neutral grey icon (no accent colour), text in the normal text colour.
struct PlaceLabel: View {
  let place: Place

  var body: some View {
    Label {
      Text(place.name).foregroundStyle(.primary)
    } icon: {
      Image(systemName: place.icon).foregroundStyle(.secondary)
    }
  }
}

struct SidebarView: View {
  @ObservedObject var model: NativeModel
  /// Folded sections (Notebooks, Tags, Saved Links, More), kept between launches (Justin, 2026-12-21).
  @AppStorage("notewell-sidebar-collapsed") private var collapsedRaw = ""

  private func expanded(_ name: String) -> Binding<Bool> {
    Binding(
      get: { !collapsedRaw.split(separator: "\n").contains(Substring(name)) },
      set: { open in
        var names = collapsedRaw.split(separator: "\n").map(String.init).filter { $0 != name }
        if !open { names.append(name) }
        collapsedRaw = names.joined(separator: "\n")
      })
  }

  @ViewBuilder private func rows(_ places: [Place]) -> some View {
    ForEach(places) { p in
      if p.id.hasPrefix("tool:") {
        Button {
          model.send("tool", ["id": p.id])
        } label: {
          PlaceLabel(place: p)
        }
        .foregroundStyle(.primary)
      } else {
        PlaceLabel(place: p)
          .badge(p.count)
          .tag(Optional(p.id))
      }
    }
  }

  var body: some View {
    List(selection: $model.place) {
      ForEach(model.sections, id: \.0) { section in
        if section.0.isEmpty {
          Section { rows(section.1) }
        } else {
          // A section header with a chevron: tap to fold or unfold.
          Section(section.0, isExpanded: expanded(section.0)) { rows(section.1) }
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
          model.showSettings = true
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

/// A list thumbnail: the note's own picture arrives as a small data URL (made by the page), web images as https.
struct ThumbView: View {
  let thumb: String

  var body: some View {
    if thumb.hasPrefix("data:"), let image = ThumbView.decode(thumb) {
      Image(uiImage: image).resizable().scaledToFill()
    } else if let url = URL(string: thumb) {
      AsyncImage(url: url) { image in
        image.resizable().scaledToFill()
      } placeholder: {
        Color.secondary.opacity(0.15)
      }
    }
  }

  private static var cache: [String: UIImage] = [:]
  static func decode(_ dataURL: String) -> UIImage? {
    if let hit = cache[dataURL] { return hit }
    guard let comma = dataURL.firstIndex(of: ","),
      let data = Data(base64Encoded: String(dataURL[dataURL.index(after: comma)...])),
      let image = UIImage(data: data)
    else { return nil }
    if cache.count > 400 { cache.removeAll() }
    cache[dataURL] = image
    return image
  }
}

/// The long-press preview of a note in the list (like Notes): title, when, and the start of the text.
struct NotePreview: View {
  let row: NoteRow

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(row.title).font(.title2.bold()).lineLimit(2)
      Text(row.meta).font(.caption).foregroundStyle(.secondary)
      if let thumb = row.thumb {
        ThumbView(thumb: thumb)
          .frame(maxWidth: .infinity, minHeight: 120, maxHeight: 160)
          .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
      }
      Text(row.snippet.isEmpty ? "No additional text" : row.snippet)
        .font(.body)
        .foregroundStyle(row.snippet.isEmpty ? .secondary : .primary)
        .frame(maxWidth: .infinity, alignment: .leading)
      Spacer(minLength: 0)
    }
    .padding(20)
    .frame(width: 340, height: 420, alignment: .topLeading)
    .background(noteBackground)
  }
}

struct NoteRowView: View {
  let row: NoteRow

  var body: some View {
    HStack(alignment: .center, spacing: 12) {
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 4) {
          if row.pinned { Image(systemName: "pin.fill").font(.caption2).foregroundStyle(.secondary) }
          if row.starred { Image(systemName: "star.fill").font(.caption2).foregroundStyle(.yellow) }
          Text(row.title).font(.headline).lineLimit(1)
        }
        Text(row.snippet.isEmpty ? "No additional text" : row.snippet)
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .lineLimit(2, reservesSpace: true)
        Text(row.meta).font(.caption).foregroundStyle(.tertiary).lineLimit(1)
      }
      // The text takes all the room, so every thumbnail lines up at the trailing edge.
      .frame(maxWidth: .infinity, alignment: .leading)
      if let thumb = row.thumb {
        ThumbView(thumb: thumb)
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
                  model.act("pin", row.id)
                } label: {
                  Label(row.pinned ? "Unpin" : "Pin", systemImage: row.pinned ? "pin.slash.fill" : "pin.fill")
                }
                .tint(.orange)
              }
              .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                Button(role: .destructive) {
                  model.act("trash", row.id)
                } label: {
                  Label("Delete", systemImage: "trash.fill")
                }
                // Its own red: it takes over the frame's tint (the text colour), which is white in dark mode.
                .tint(.red)
                Button {
                  model.act("star", row.id)
                } label: {
                  Label(row.starred ? "Unstar" : "Star", systemImage: row.starred ? "star.slash.fill" : "star.fill")
                }
                .tint(.yellow)
              }
              .contextMenu {
                Button {
                  model.send("select", ["id": row.id])
                  model.compactColumn = .detail
                } label: {
                  Label("Open", systemImage: "doc.text")
                }
                Button {
                  model.act("star", row.id)
                } label: {
                  Label(row.starred ? "Remove from Shortcuts" : "Add to Shortcuts", systemImage: row.starred ? "star.slash" : "star")
                }
                Button {
                  model.act("pin", row.id)
                } label: {
                  Label(row.pinned ? "Unpin" : "Pin to Top", systemImage: row.pinned ? "pin.slash" : "pin")
                }
                Button {
                  model.send("duplicate", ["id": row.id])
                } label: {
                  Label("Duplicate", systemImage: "plus.square.on.square")
                }
                Button(role: .destructive) {
                  model.act("trash", row.id)
                } label: {
                  Label("Move to Trash", systemImage: "trash")
                }
              } preview: {
                NotePreview(row: row)
              }
          }
        }
      }
    }
    .listStyle(.insetGrouped)
    .scrollDismissesKeyboard(.immediately)
    .navigationTitle(model.listTitle)
    .searchable(text: $model.search, isPresented: $model.searching, prompt: "Search")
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
      .tint(.primary) // the note's toolbar buttons in the text colour, not teal
      // Edge to edge top and bottom (the page pads itself with the safe-area insets); the side with the
      // toolbar column (iPhone Duo) stays clear.
      .ignoresSafeArea(.container, edges: .vertical)
      // NOT ignoring the keyboard: SwiftUI shrinks the note area together with the keyboard's own animation, and
      // the page just fills it (src/lib/viewport.ts). The page correcting afterwards made the note jump.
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
            Menu {
              Button { model.attach("photos") } label: { Label("Photo Library", systemImage: "photo.on.rectangle") }
              if Attacher.cameraAllowed {
                Button { model.attach("camera") } label: { Label("Take Photo", systemImage: "camera") }
              }
              Button { model.attach("files") } label: { Label("Choose File", systemImage: "folder") }
              Button { model.attach("audio") } label: { Label("Audio File", systemImage: "waveform") }
              Button { model.attach("link") } label: { Label("Web Link", systemImage: "link") }
            } label: {
              Label("Attach", systemImage: "paperclip")
            }
            Spacer()
            Button {
              model.showTags = true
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
  @Environment(\.horizontalSizeClass) private var sizeClass

  var body: some View {
    ZStack(alignment: .topLeading) {
      KeeperView(host: host).frame(width: 1, height: 1)
      split
    }
    .tint(notewellTeal)
    .onAppear { model.isCompact = sizeClass != .regular }
    .onChange(of: sizeClass) { value in model.isCompact = value != .regular }
    .onChange(of: model.compactColumn) { column in
      // The page remembers whether a note was open, to reopen it next time.
      model.send("column", ["text": column == .detail ? "detail" : "list"])
    }
    .overlay(alignment: .bottom) {
      if let toast = model.toast {
        ToastView(model: model, toast: toast)
          .transition(.move(edge: .bottom).combined(with: .opacity))
      }
    }
    .sheet(isPresented: $model.showTags) { TagSheet(model: model) }
    .sheet(isPresented: $model.showSettings) { SettingsSheet(model: model) }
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

// MARK: - Notice

/// "Moved to Trash · Undo" as a floating banner over the native views (the page's own notice would be drawn in the
/// hidden web view while the list is showing). Goes away after 4 seconds or on Undo.
struct ToastView: View {
  @ObservedObject var model: NativeModel
  let toast: ToastInfo

  var body: some View {
    HStack(spacing: 14) {
      Text(toast.text)
        .font(.subheadline)
        .lineLimit(2)
        .fixedSize(horizontal: false, vertical: true)
      if !toast.action.isEmpty {
        Button(toast.action) {
          model.send("toastAction", [:])
          withAnimation(.snappy) { model.toast = nil }
        }
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(.primary)
      }
    }
    .padding(.horizontal, 18)
    .padding(.vertical, 13)
    .background(.regularMaterial, in: Capsule())
    .shadow(color: .black.opacity(0.18), radius: 12, y: 4)
    .padding(.horizontal, 20)
    .padding(.bottom, 64)
    .task(id: toast.key) {
      try? await Task.sleep(nanoseconds: 4_000_000_000)
      if model.toast?.key == toast.key {
        withAnimation(.snappy) { model.toast = nil }
        model.send("toastDismiss", [:])
      }
    }
  }
}

// MARK: - Settings

struct SettingsSheet: View {
  @ObservedObject var model: NativeModel
  @Environment(\.dismiss) private var dismiss

  private func pref(_ key: String, _ on: Bool) -> Binding<Bool> {
    Binding(
      get: { key == "waCopy" ? model.settings.waCopy : model.settings.checkedToBottom },
      set: { value in
        if key == "waCopy" { model.settings.waCopy = value } else { model.settings.checkedToBottom = value }
        model.send("pref", ["kind": key, "text": value ? "true" : "false"])
      })
  }

  var body: some View {
    NavigationStack {
      Form {
        Section("Appearance") {
          Picker("Theme", selection: Binding(
            get: { model.theme },
            set: { value in
              model.theme = value
              model.send("theme", ["text": value])
            })
          ) {
            Text("System").tag("system")
            Text("Light").tag("light")
            Text("Dark").tag("dark")
          }
          .pickerStyle(.segmented)
          Picker("Accent Colour", selection: Binding(
            get: { model.accent },
            set: { value in
              model.accent = value
              model.send("accent", ["text": value])
            })
          ) {
            Text("Teal").tag("teal")
            Text("Green").tag("green")
            Text("Harbour").tag("harbour")
            Text("Pine").tag("pine")
          }
        }
        Section {
          Toggle("Move Ticked Items to the Bottom", isOn: pref("checkedToBottom", model.settings.checkedToBottom))
        } header: {
          Text("Checklists")
        } footer: {
          Text("Unticking puts an item back where it was.")
        }
        Section {
          Toggle("WhatsApp-Style Formatting", isOn: pref("waCopy", model.settings.waCopy))
        } header: {
          Text("Copying")
        } footer: {
          Text(verbatim: "Pastes *bold*, _italic_ and lists into chat apps.")
        }
        Section("Sync") {
          LabeledContent("Dropbox", value: model.settings.dropbox ? "Connected" : "Not connected")
          if model.settings.dropbox {
            LabeledContent("Status", value: model.settings.sync)
            Button("Sync Now") { model.send("sync", [:]) }
          }
        }
        Section {
          Button {
            dismiss()
            model.send("settings", [:])
          } label: {
            Label("Accounts, Backup & Export\u{2026}", systemImage: "ellipsis.circle")
          }
        } footer: {
          Text("Dropbox sign-in, Raindrop.io, backups, export and restore.")
        }
        Section {
          LabeledContent("Build", value: model.settings.build)
        }
      }
      .navigationTitle("Settings")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { dismiss() }
        }
      }
    }
    .tint(notewellTeal)
  }
}

// MARK: - Tags

/// The open note's tags as a sheet (like Reminders' tag picker): remove with ×, pick from all tags, or type a new one.
struct TagSheet: View {
  @ObservedObject var model: NativeModel
  @Environment(\.dismiss) private var dismiss
  @State private var query = ""

  private var current: [String] { model.note?.tags ?? [] }
  private var all: [String] { model.places.filter { $0.section == "Tags" }.map(\.name) }
  private var typed: String { query.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "#", with: "") }
  private var canAdd: Bool {
    !typed.isEmpty && !current.contains { $0.caseInsensitiveCompare(typed) == .orderedSame }
  }
  private var matches: [String] {
    all.filter { t in !current.contains(t) && (typed.isEmpty || t.localizedCaseInsensitiveContains(typed)) }
  }

  var body: some View {
    NavigationStack {
      List {
        if !current.isEmpty {
          Section("On This Note") {
            ForEach(current, id: \.self) { tag in
              HStack {
                Label(tag, systemImage: "tag.fill").foregroundStyle(.primary)
                Spacer()
                Button {
                  set(current.filter { $0 != tag })
                } label: {
                  Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Remove \(tag)")
              }
            }
          }
        }
        if canAdd && !all.contains(where: { $0.caseInsensitiveCompare(typed) == .orderedSame }) {
          Section {
            Button {
              add(typed)
            } label: {
              Label("Add \u{201C}\(typed)\u{201D}", systemImage: "plus.circle.fill")
            }
          }
        }
        if !matches.isEmpty {
          Section(current.isEmpty ? "Tags" : "Add") {
            ForEach(matches, id: \.self) { tag in
              Button {
                add(tag)
              } label: {
                Label(tag, systemImage: "tag")
              }
            }
          }
        }
      }
      .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find or add a tag")
      .onSubmit(of: .search) { if canAdd { add(typed) } }
      .navigationTitle("Tags")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { dismiss() }
        }
      }
    }
    .presentationDetents([.medium, .large])
    .tint(notewellTeal)
  }

  private func add(_ tag: String) {
    set(current + [tag])
    query = ""
  }

  private func set(_ tags: [String]) {
    UISelectionFeedbackGenerator().selectionChanged()
    model.note?.tags = tags
    model.send("setTags", ["text": tags.joined(separator: "\n")])
  }
}

// MARK: - Attach (native pickers)

/// Photo library, camera and Files, with iOS's own pickers. What's picked goes to the page as base64 (event "files"),
/// which adds it exactly like a dropped / pasted file (pictures, audio clips, attachments). Photos become JPEG so
/// every device can show them (Windows can't show HEIC).
final class Attacher: NSObject, PHPickerViewControllerDelegate, UIImagePickerControllerDelegate,
  UINavigationControllerDelegate, UIDocumentPickerDelegate
{
  var present: (UIViewController) -> Void = { _ in }
  var deliver: ([[String: String]]) -> Void = { _ in }
  var askLink: () -> Void = {}

  static var cameraAllowed: Bool {
    UIImagePickerController.isSourceTypeAvailable(.camera)
      && Bundle.main.object(forInfoDictionaryKey: "NSCameraUsageDescription") != nil
  }

  func menuElements() -> [UIMenuElement] {
    var items: [UIMenuElement] = [
      UIAction(title: "Photo Library", image: UIImage(systemName: "photo.on.rectangle")) { [weak self] _ in self?.photos() }
    ]
    if Attacher.cameraAllowed {
      items.append(UIAction(title: "Take Photo", image: UIImage(systemName: "camera")) { [weak self] _ in self?.camera() })
    }
    if Attacher.canScan {
      items.append(UIAction(title: "Scan Document", image: UIImage(systemName: "doc.viewfinder")) { [weak self] _ in self?.scan() })
    }
    items.append(contentsOf: [
      UIAction(title: "Choose File", image: UIImage(systemName: "folder")) { [weak self] _ in self?.files([.item]) },
      UIAction(title: "Audio File", image: UIImage(systemName: "waveform")) { [weak self] _ in self?.files([.audio]) },
      UIAction(title: "Web Link", image: UIImage(systemName: "link")) { [weak self] _ in self?.askLink() },
    ])
    return items
  }

  func run(_ kind: String) {
    switch kind {
    case "photos": photos()
    case "camera": camera()
    case "scan": scan()
    case "files": files([.item])
    case "audio": files([.audio])
    default: askLink()
    }
  }

  func photos() {
    var config = PHPickerConfiguration()
    config.filter = .images
    config.selectionLimit = 10
    let picker = PHPickerViewController(configuration: config)
    picker.delegate = self
    present(picker)
  }

  func camera() {
    guard Attacher.cameraAllowed else { return }
    let picker = UIImagePickerController()
    picker.sourceType = .camera
    picker.delegate = self
    present(picker)
  }

  func files(_ types: [UTType]) {
    let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
    picker.allowsMultipleSelection = true
    picker.delegate = self
    present(picker)
  }

  static func jpeg(_ image: UIImage, name: String) -> [String: String]? {
    // At most 2560 px on the long side: plenty for a note, and keeps sync quick.
    let longest = max(image.size.width, image.size.height)
    var out = image
    if longest > 2560 {
      let scale = 2560 / longest
      let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
      out = UIGraphicsImageRenderer(size: size).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
    }
    guard let data = out.jpegData(compressionQuality: 0.85) else { return nil }
    return ["name": name, "mime": "image/jpeg", "data": data.base64EncodedString()]
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    guard !results.isEmpty else { return }
    let group = DispatchGroup()
    var out = [[String: String]?](repeating: nil, count: results.count)
    for (i, result) in results.enumerated() {
      let provider = result.itemProvider
      guard provider.canLoadObject(ofClass: UIImage.self) else { continue }
      group.enter()
      provider.loadObject(ofClass: UIImage.self) { object, _ in
        var file: [String: String]? = nil
        if let image = object as? UIImage {
          let base = (provider.suggestedName ?? "Photo \(i + 1)")
          file = Attacher.jpeg(image, name: base + ".jpg")
        }
        // Results come back on different threads: collect them on the main thread.
        DispatchQueue.main.async {
          out[i] = file
          group.leave()
        }
      }
    }
    group.notify(queue: .main) { [weak self] in
      let files = out.compactMap { $0 }
      if !files.isEmpty { self?.deliver(files) }
    }
  }

  func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
    picker.dismiss(animated: true)
    guard let image = info[.originalImage] as? UIImage else { return }
    DispatchQueue.global(qos: .userInitiated).async {
      let stamp = ISO8601DateFormatter().string(from: Date()).prefix(19).replacingOccurrences(of: ":", with: ".")
      if let file = Attacher.jpeg(image, name: "Photo \(stamp).jpg") {
        DispatchQueue.main.async { self.deliver([file]) }
      }
    }
  }

  func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
    picker.dismiss(animated: true)
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    DispatchQueue.global(qos: .userInitiated).async {
      var files: [[String: String]] = []
      for url in urls {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url), data.count <= 25 * 1024 * 1024 else { continue }
        let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        files.append(["name": url.lastPathComponent, "mime": mime, "data": data.base64EncodedString()])
      }
      if !files.isEmpty { DispatchQueue.main.async { self.deliver(files) } }
    }
  }
}

// MARK: - Keyboard bar

/// A row of buttons you can swipe, also when the swipe starts on a button (UIScrollView leaves those to the button).
private final class SwipeRow: UIScrollView {
  override func touchesShouldCancel(in view: UIView) -> Bool { true }
}

/// The formatting bar above the keyboard, like Evernote's (Justin, 2026-12-23): a strip across the whole width with
/// every button in one swipeable row that fades out at the right, and a fixed "hide keyboard" button after it.
/// It's the web view's input accessory view, so iOS places and animates it with the keyboard (iPhone Duo, floating
/// keyboard, hardware keyboard: all handled by iOS). Shown whenever the keyboard is open.
final class KeyboardBar {
  weak var model: NativeModel?
  weak var attacher: Attacher?
  weak var webview: WKWebView?
  var format = FormatState() {
    didSet { if format != oldValue { refresh() } }
  }
  private let tick = UISelectionFeedbackGenerator()
  private let height: CGFloat = 48
  /// One colour for the whole strip, the "hide keyboard" end included (Justin, 2026-12-23: "one bar").
  static let background = UIColor.secondarySystemBackground
  private var row: UIStackView?
  /// Every button with what it looks like for the current cursor position.
  private var states: [(button: UIButton, on: (FormatState) -> Bool, enabled: (FormatState) -> Bool)] = []

  lazy var accessory: UIView = build()

  private func send(_ kind: String) {
    tick.selectionChanged()
    model?.send("fmt", ["kind": kind])
  }

  // MARK: Buttons

  private func base(_ symbol: String, _ label: String) -> UIButton {
    var c = UIButton.Configuration.plain()
    c.image = UIImage(systemName: symbol)
    c.preferredSymbolConfigurationForImage = UIImage.SymbolConfiguration(pointSize: 19, weight: .regular)
    c.contentInsets = .zero
    c.background.cornerRadius = 8
    c.background.backgroundInsets = NSDirectionalEdgeInsets(top: 6, leading: 4, bottom: 6, trailing: 4)
    let b = UIButton(configuration: c)
    b.accessibilityLabel = label
    b.configurationUpdateHandler = { b in
      var c = b.configuration
      // No accent colour in the app's controls: on = full text colour on a grey tile, off = softer grey.
      c?.baseForegroundColor = !b.isEnabled ? .quaternaryLabel : b.isSelected ? .label : .secondaryLabel
      c?.background.backgroundColor = b.isSelected || b.isHighlighted ? .tertiarySystemFill : .clear
      b.configuration = c
    }
    b.widthAnchor.constraint(equalToConstant: 50).isActive = true
    return b
  }

  private func add(
    _ symbol: String, _ label: String, _ kind: String,
    on: @escaping (FormatState) -> Bool = { _ in false }, enabled: @escaping (FormatState) -> Bool = { _ in true }
  ) {
    let b = base(symbol, label)
    b.addAction(UIAction { [weak self] _ in self?.send(kind) }, for: .touchUpInside)
    states.append((b, on, enabled))
    row?.addArrangedSubview(b)
  }

  private func addMenu(
    _ symbol: String, _ label: String, on: @escaping (FormatState) -> Bool = { _ in false },
    _ items: @escaping () -> [UIMenuElement]
  ) {
    let b = base(symbol, label)
    b.menu = UIMenu(children: [UIDeferredMenuElement.uncached { done in done(items()) }])
    b.showsMenuAsPrimaryAction = true
    states.append((b, on, { _ in true }))
    row?.addArrangedSubview(b)
  }

  // MARK: Menus

  private func choice(_ title: String, _ image: UIImage?, _ kind: String, on: Bool = false) -> UIAction {
    UIAction(title: title, image: image, state: on ? .on : .off) { [weak self] _ in self?.send(kind) }
  }

  private func insertMenu() -> [UIMenuElement] {
    let blocks = UIMenu(title: "", options: .displayInline, children: [
      choice("Divider", UIImage(systemName: "minus"), "divider"),
      choice("Table", UIImage(systemName: "tablecells"), "table"),
      choice("Toggle Block", UIImage(systemName: "chevron.right.square"), "toggle"),
      choice("Quote", UIImage(systemName: "text.quote"), "quote"),
      choice("Link to Note", UIImage(systemName: "doc.text"), "notelink"),
      choice("Date", UIImage(systemName: "calendar"), "date"),
    ])
    return [UIMenu(title: "", options: .displayInline, children: attacher?.menuElements() ?? []), blocks]
  }

  private func styleMenu() -> [UIMenuElement] {
    let f = format
    return [
      choice("Title", UIImage(systemName: "textformat.size.larger"), "h1", on: f.heading == 1),
      choice("Heading", UIImage(systemName: "textformat.size"), "h2", on: f.heading == 2),
      choice("Subheading", UIImage(systemName: "textformat.size.smaller"), "h3", on: f.heading == 3),
      choice("Body", UIImage(systemName: "text.alignleft"), "body", on: f.heading == 0 && !f.inList),
    ]
  }

  private func dot(_ rgb: UInt32) -> UIImage? {
    let color = UIColor(
      red: CGFloat((rgb >> 16) & 0xFF) / 255, green: CGFloat((rgb >> 8) & 0xFF) / 255, blue: CGFloat(rgb & 0xFF) / 255, alpha: 1)
    return UIImage(systemName: "circle.fill")?.withTintColor(color, renderingMode: .alwaysOriginal)
  }

  /// Same colours as the desktop toolbar (Toolbar.tsx TEXT_COLORS / HIGHLIGHTS).
  private func colorMenu() -> [UIMenuElement] {
    let colors: [(String, UInt32)] = [
      ("Gray", 0x8a8a8a), ("Red", 0xe03b3b), ("Orange", 0xf0801a), ("Yellow", 0xd4a500),
      ("Green", 0x14995b), ("Blue", 0x2f6fde), ("Purple", 0x8b4fd8),
    ]
    return [choice("Default", UIImage(systemName: "circle"), "color:")]
      + colors.map { choice($0.0, dot($0.1), String(format: "color:#%06x", $0.1)) }
  }

  private func highlightMenu() -> [UIMenuElement] {
    let colors: [(String, UInt32)] = [
      ("Yellow", 0xfff1a8), ("Green", 0xc9f2d6), ("Blue", 0xcde3ff), ("Pink", 0xffd6e7), ("Orange", 0xffe0bf), ("Purple", 0xe6dbff),
    ]
    return [choice("None", UIImage(systemName: "circle.slash"), "highlight:")]
      + colors.map { choice($0.0, dot($0.1), String(format: "highlight:#%06x", $0.1)) }
  }

  // MARK: The strip

  private func build() -> UIView {
    let view = UIView(frame: CGRect(x: 0, y: 0, width: 390, height: height))
    view.autoresizingMask = [.flexibleWidth]
    view.backgroundColor = KeyboardBar.background

    let scroll = SwipeRow()
    scroll.showsHorizontalScrollIndicator = false
    scroll.alwaysBounceHorizontal = true
    scroll.contentInsetAdjustmentBehavior = .never // no extra room for the Duo's side column
    scroll.contentInset = UIEdgeInsets(top: 0, left: 4, bottom: 0, right: 24)
    let row = UIStackView()
    row.axis = .horizontal
    row.alignment = .fill
    self.row = row
    scroll.addSubview(row)

    let fade = FadeView()
    let hide = base("chevron.down", "Hide keyboard")
    hide.addAction(UIAction { [weak self] _ in self?.webview?.endEditing(true) }, for: .touchUpInside)
    let end = UIView()
    end.backgroundColor = KeyboardBar.background
    let top = UIView()
    top.backgroundColor = .separator

    for v in [scroll, fade, end, top, hide] as [UIView] {
      v.translatesAutoresizingMaskIntoConstraints = false
      view.addSubview(v)
    }
    row.translatesAutoresizingMaskIntoConstraints = false
    let safe = view.safeAreaLayoutGuide
    let hair = 1 / UIScreen.main.scale
    NSLayoutConstraint.activate([
      top.topAnchor.constraint(equalTo: view.topAnchor),
      top.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      top.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      top.heightAnchor.constraint(equalToConstant: hair),
      // To the screen's edge, NOT the safe area: on iPhone Duo that leaves out the side column (clock, back, ⋯),
      // which ends above the keyboard, so the bar stopped short of it (Justin, 2026-12-23).
      hide.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -8),
      hide.topAnchor.constraint(equalTo: view.topAnchor),
      hide.heightAnchor.constraint(equalToConstant: height),
      end.leadingAnchor.constraint(equalTo: hide.leadingAnchor, constant: -2),
      end.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      end.topAnchor.constraint(equalTo: view.topAnchor),
      end.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      scroll.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
      scroll.trailingAnchor.constraint(equalTo: end.leadingAnchor),
      scroll.topAnchor.constraint(equalTo: view.topAnchor),
      scroll.heightAnchor.constraint(equalToConstant: height),
      fade.trailingAnchor.constraint(equalTo: end.leadingAnchor),
      fade.topAnchor.constraint(equalTo: view.topAnchor, constant: hair),
      fade.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      fade.widthAnchor.constraint(equalToConstant: 36),
      row.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
      row.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
      row.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
      row.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
      row.heightAnchor.constraint(equalToConstant: height),
    ])

    add("arrow.uturn.backward", "Undo", "undo", enabled: { $0.canUndo })
    addMenu("plus.app.fill", "Insert") { [weak self] in self?.insertMenu() ?? [] }
    add("bold", "Bold", "bold", on: { $0.bold })
    add("italic", "Italic", "italic", on: { $0.italic })
    let picture = base("photo", "Add picture")
    picture.addAction(UIAction { [weak self] _ in self?.attacher?.photos() }, for: .touchUpInside)
    states.append((picture, { _ in false }, { _ in true }))
    row.addArrangedSubview(picture)
    addMenu("character", "Text colour", on: { $0.color }) { [weak self] in self?.colorMenu() ?? [] }
    addMenu("highlighter", "Highlight", on: { $0.highlight }) { [weak self] in self?.highlightMenu() ?? [] }
    add("list.number", "Numbered list", "ordered", on: { $0.ordered })
    add("list.bullet", "Bulleted list", "bullet", on: { $0.bullet })
    add("checklist", "Checklist", "task", on: { $0.task })
    addMenu("textformat.size", "Text style", on: { $0.heading > 0 }) { [weak self] in self?.styleMenu() ?? [] }
    add("underline", "Underline", "underline", on: { $0.underline })
    add("strikethrough", "Strikethrough", "strike", on: { $0.strike })
    add("decrease.indent", "Outdent", "outdent", enabled: { $0.inList })
    add("increase.indent", "Indent", "indent", enabled: { $0.inList })
    add("arrow.uturn.forward", "Redo", "redo", enabled: { $0.canRedo })
    refresh()
    return view
  }

  private func refresh() {
    for s in states {
      s.button.isSelected = s.on(format)
      s.button.isEnabled = format.editing && s.enabled(format)
    }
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

/// The row's buttons fade into the strip before the "hide keyboard" button: there's more to swipe to.
private final class FadeView: UIView {
  override class var layerClass: AnyClass { CAGradientLayer.self }

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    paint()
    registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: FadeView, _: UITraitCollection) in view.paint() }
  }
  required init?(coder: NSCoder) { return nil }

  private func paint() {
    guard let gradient = layer as? CAGradientLayer else { return }
    let color = KeyboardBar.background.resolvedColor(with: traitCollection)
    gradient.colors = [color.withAlphaComponent(0).cgColor, color.cgColor]
    gradient.startPoint = CGPoint(x: 0, y: 0.5)
    gradient.endPoint = CGPoint(x: 1, y: 0.5)
  }
}

// MARK: - Plugin

/// Reminders as local notifications: iOS shows them by itself, also when Notewell isn't running. They need no paid
/// developer account (unlike push). Tapping one opens its note.
final class ReminderAlerts: NSObject, UNUserNotificationCenterDelegate {
  static let shared = ReminderAlerts()

  /// Replaces everything planned earlier with this list.
  func schedule(_ list: [UpcomingReminder]) {
    let center = UNUserNotificationCenter.current()
    let plan = {
      center.removeAllPendingNotificationRequests()
      for r in list {
        let seconds = r.at / 1000 - Date().timeIntervalSince1970
        if seconds <= 0 { continue }
        let content = UNMutableNotificationContent()
        content.title = "Reminder"
        content.body = r.title
        content.sound = .default
        content.userInfo = ["note": r.id]
        let when = UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false)
        center.add(UNNotificationRequest(identifier: "reminder-\(r.id)", content: content, trigger: when))
      }
    }
    if list.isEmpty { return plan() }
    // iOS asks once, the first time there is a reminder.
    center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
      if granted { plan() }
    }
  }

  /// Notewell is on screen: it shows its own notice.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    done([.sound])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void
  ) {
    if let id = response.notification.request.content.userInfo["note"] as? String,
      let url = URL(string: "notewell://note?id=\(id)")
    {
      NotewellNativePlugin.receive(url)
    }
    done()
  }
}

class NotewellNativePlugin: Plugin {
  let model = NativeModel()
  let keyboardBar = KeyboardBar()
  let attacher = Attacher()
  private let thump = UIImpactFeedbackGenerator(style: .light)
  weak var webview: WKWebView?
  var installed = false
  /// The window's original root (the plain web view controller), kept alive while the frame is shown.
  var previousRoot: UIViewController?

  // MARK: notewell:// links (widgets, quick actions, share sheet)
  //
  // Caught here, in the app's own URL handling: the Tauri side didn't pass them on (Justin, 2026-12-09: "New note"
  // only reopened the last note). They wait until the page has started the frame, then go to it as action "link".

  private static weak var current: NotewellNativePlugin?
  private static var started = false
  private static var pendingLinks: [String] = []

  static func receive(_ url: URL) {
    guard url.scheme?.lowercased() == "notewell" else { return }
    DispatchQueue.main.async {
      if started, let plugin = current {
        plugin.trigger("action", data: ["type": "link", "text": url.absoluteString])
      } else {
        pendingLinks.append(url.absoluteString)
      }
    }
  }

  /// Puts `make(original)` in place of `sel` on `cls`, keeping the original (own or inherited) to call on.
  private static func wrap(_ cls: AnyClass, _ sel: Selector, _ types: String, _ make: (IMP?) -> IMP) {
    let original = class_getInstanceMethod(cls, sel).map(method_getImplementation)
    let imp = make(original)
    if !class_addMethod(cls, sel, imp, types), let method = class_getInstanceMethod(cls, sel) {
      method_setImplementation(method, imp)
    }
  }

  static func installLinkHandlers() {
    let app = UIApplication.shared
    if let delegate = app.delegate, let cls = object_getClass(delegate) {
      // A link opening the app (widget, share sheet, quick action).
      let openSel = NSSelectorFromString("application:openURL:options:")
      typealias OpenFn = @convention(c) (AnyObject, Selector, AnyObject, NSURL, NSDictionary) -> Bool
      wrap(cls, openSel, "B@:@@@") { original in
        let block: @convention(block) (AnyObject, AnyObject, NSURL, NSDictionary) -> Bool = { this, app, url, options in
          receive(url as URL)
          if let original { return unsafeBitCast(original, to: OpenFn.self)(this, openSel, app, url, options) }
          return true
        }
        return imp_implementationWithBlock(unsafeBitCast(block, to: AnyObject.self))
      }
      // Long press on the app icon (Info.ios.plist UIApplicationShortcutItems).
      let shortcutSel = NSSelectorFromString("application:performActionForShortcutItem:completionHandler:")
      let shortcut: @convention(block) (AnyObject, UIApplication, UIApplicationShortcutItem, @escaping @convention(block) (Bool) -> Void) -> Void = {
        _, _, item, done in
        let action = item.type.replacingOccurrences(of: "com.notewell.", with: "")
        if let url = URL(string: "notewell://\(action)") { receive(url) }
        done(true)
      }
      class_addMethod(cls, shortcutSel, imp_implementationWithBlock(unsafeBitCast(shortcut, to: AnyObject.self)), "v@:@@@?")
    }
    // Apps with scenes get links and quick actions through the scene delegate instead.
    for scene in app.connectedScenes {
      guard let delegate = scene.delegate, let cls = object_getClass(delegate) else { continue }
      let contextsSel = NSSelectorFromString("scene:openURLContexts:")
      typealias ContextsFn = @convention(c) (AnyObject, Selector, AnyObject, NSSet) -> Void
      wrap(cls, contextsSel, "v@:@@") { original in
        let block: @convention(block) (AnyObject, AnyObject, NSSet) -> Void = { this, scene, contexts in
          for case let context as UIOpenURLContext in contexts { receive(context.url) }
          if let original { unsafeBitCast(original, to: ContextsFn.self)(this, contextsSel, scene, contexts) }
        }
        return imp_implementationWithBlock(unsafeBitCast(block, to: AnyObject.self))
      }
      let sceneShortcutSel = NSSelectorFromString("windowScene:performActionForShortcutItem:completionHandler:")
      let sceneShortcut: @convention(block) (AnyObject, UIWindowScene, UIApplicationShortcutItem, @escaping @convention(block) (Bool) -> Void) -> Void = {
        _, _, item, done in
        let action = item.type.replacingOccurrences(of: "com.notewell.", with: "")
        if let url = URL(string: "notewell://\(action)") { receive(url) }
        done(true)
      }
      class_addMethod(cls, sceneShortcutSel, imp_implementationWithBlock(unsafeBitCast(sceneShortcut, to: AnyObject.self)), "v@:@@@?")
    }
  }

  private var keyboardObservers: [NSObjectProtocol] = []
  private var pageOffsetObservation: NSKeyValueObservation?

  @objc public override func load(webview: WKWebView) {
    self.webview = webview
    NotewellNativePlugin.current = self
    NotewellNativePlugin.installLinkHandlers()
    UNUserNotificationCenter.current().delegate = ReminderAlerts.shared
    // Tell the page when the keyboard comes and goes (it switches to its typing layout at once).
    let center = NotificationCenter.default
    keyboardObservers = [
      center.addObserver(forName: UIResponder.keyboardWillShowNotification, object: nil, queue: .main) { [weak self] _ in
        self?.trigger("action", data: ["type": "keyboard", "text": "open"])
      },
      center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { [weak self] _ in
        self?.trigger("action", data: ["type": "keyboard", "text": "closed"])
      },
    ]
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
        // Links that arrived while the app was starting (the widget / share sheet that opened it) go back with the
        // answer, so the page knows before it decides what to show.
        let links = NotewellNativePlugin.pendingLinks.joined(separator: "\n")
        NotewellNativePlugin.pendingLinks = []
        NotewellNativePlugin.started = true
        invoke.resolve(["native": true, "links": links])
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
    if let accent = a.accent, model.accent != accent { model.accent = accent }
    if let format = a.format { keyboardBar.format = format }
    if let settings = a.settings, model.settings != settings { model.settings = settings }
    if let json = a.widgetJson { writeWidgetData(json) }
    if let reminders = a.reminders { ReminderAlerts.shared.schedule(reminders) }
    if a.showList == true { model.compactColumn = .content }
    if let toast = a.toast {
      withAnimation(.snappy) { model.toast = toast.text.isEmpty ? nil : toast }
    }
    if a.focusSearch == true {
      model.compactColumn = .content
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { self.model.searching = true }
    }
    if a.clearNote == true {
      model.note = nil
    } else if let note = a.note {
      model.note = note
    }
    if let selected = a.selected {
      let value: String? = selected.isEmpty ? nil : selected
      let opening = a.open == true && value != nil
      // One column at a time (iPhone): a selected row means the note is shown, so the page's selection only applies
      // when it asks to open a note (or clears it). Otherwise every page update (sync status, a thumbnail, …) after
      // swiping back re-selected the note and iOS opened it again.
      if (!model.isCompact || opening || value == nil), model.selected != value { model.selected = value }
      if opening { model.compactColumn = .detail }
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
    // UIKit parts (menus, pickers, share sheet, toolbar buttons) follow the window's tint: text colour, not teal.
    window.tintColor = .label
    previousRoot = window.rootViewController
    window.rootViewController = controller
    manager.viewController = controller
    // The page never scrolls as a whole (the note scrolls inside it). Without this iOS shifts the whole page up to
    // show the cursor when the keyboard comes, and the page shifts back a moment later: a jump.
    webview.scrollView.contentInsetAdjustmentBehavior = .never
    pageOffsetObservation = webview.scrollView.observe(\.contentOffset, options: [.new]) { scroll, _ in
      if scroll.contentOffset != .zero { scroll.contentOffset = .zero }
    }
    keyboardBar.model = model
    keyboardBar.webview = webview
    keyboardBar.attacher = attacher
    keyboardBar.install()
    attacher.present = { [weak self] picker in
      guard var top = self?.manager.viewController else { return }
      while let presented = top.presentedViewController { top = presented }
      top.present(picker, animated: true)
    }
    attacher.deliver = { [weak self] files in
      // As JSON text: one plain string through the bridge, however many files.
      guard let data = try? JSONSerialization.data(withJSONObject: files),
        let json = String(data: data, encoding: .utf8)
      else { return }
      self?.trigger("action", data: ["type": "files", "json": json])
    }
    attacher.askLink = { [weak self] in self?.trigger("action", data: ["type": "attachLink"]) }
    model.attach = { [weak self] kind in self?.attacher.run(kind) }
    installed = true
    return true
  }
}

@_cdecl("init_plugin_notewell_native")
public func initPlugin() -> Plugin {
  return NotewellNativePlugin()
}
