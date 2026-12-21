// Notewell's widgets (iPhone app). Every tap opens a notewell:// link; the app (NotewellNativePlugin `receive` → the
// page's openFromLink) creates the note, starts a checklist, opens search or a note.
//
// "Latest notes" reads what the app last wrote to the shared App Group (NotewellNativePlugin `writeWidgetData`): the
// newest notes, counts and the accent colour chosen in Settings. The group comes from AltStore's re-signing
// (scripts/ios-app-group.sh); without it the widget says to open Notewell instead of showing notes.
//
// Look (2026-12-21, "more modern"): header with the Notewell mark + a round compose button, the user's accent colour,
// counts as small capsules, pinned notes marked by a bar. Tinted / clear Home Screens (rendering mode .accented): no
// own backgrounds, accent parts marked widgetAccentable so iOS tints them.
//
// Added to the Xcode project by scripts/add-ios-widgets.rb in the iOS workflow (the project is generated in CI).

import SwiftUI
import WidgetKit

private let newNote = URL(string: "notewell://new")!
private let newChecklist = URL(string: "notewell://checklist")!
private let search = URL(string: "notewell://search")!
/// Just opens the app where you left off (the page ignores actions it doesn't know).
private let openApp = URL(string: "notewell://open")!
private func noteLink(_ id: String) -> URL { URL(string: "notewell://note?id=\(id)") ?? openApp }

// MARK: - Shared data (written by the app)

struct WidgetNote: Codable, Hashable {
  let id: String
  let title: String
  let snippet: String
  let when: String
  let pinned: Bool
}

struct WidgetData: Codable {
  let notes: [WidgetNote]
  let total: Int
  let reminders: Int
  let unread: Int
  let synced: String
  /// Accent colour from Settings (prefs.ts ACCENTS), "#rrggbb" for light and dark. Older app versions don't send it.
  var accentLight: String?
  var accentDark: String?
}

/// AltStore lists the App Group it really registered (ALTAppGroups); otherwise the one the app asked for.
func notewellGroup() -> UserDefaults? {
  let groups = Bundle.main.object(forInfoDictionaryKey: "ALTAppGroups") as? [String] ?? []
  return UserDefaults(suiteName: groups.first ?? "group.com.notewell.desktop")
}

func readWidgetData() -> WidgetData? {
  guard let json = notewellGroup()?.data(forKey: "widget") else { return nil }
  return try? JSONDecoder().decode(WidgetData.self, from: json)
}

// MARK: - Accent colour

private extension Color {
  /// "#0d7c78" → Color; nil when it isn't a 6-digit hex colour.
  init?(hex: String?) {
    guard var s = hex?.trimmingCharacters(in: .whitespaces) else { return nil }
    if s.hasPrefix("#") { s.removeFirst() }
    guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
    self.init(
      red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
  }
}

/// The accent for this colour scheme: the one from Settings, else Notewell's teal.
private func notewellAccent(_ data: WidgetData?, _ scheme: ColorScheme) -> Color {
  let chosen = scheme == .dark ? data?.accentDark : data?.accentLight
  return Color(hex: chosen) ?? (scheme == .dark ? Color(red: 0.25, green: 0.71, blue: 0.68) : Color(red: 0.05, green: 0.49, blue: 0.47))
}

// MARK: - Timeline

struct NotesEntry: TimelineEntry {
  let date: Date
  let data: WidgetData?
}

struct NotesProvider: TimelineProvider {
  static let sample = WidgetData(
    notes: [
      WidgetNote(id: "1", title: "Groceries", snippet: "Milk, bread, coffee beans", when: "10:24", pinned: true),
      WidgetNote(id: "2", title: "Project ideas", snippet: "Widgets with the latest notes", when: "Yesterday", pinned: false),
      WidgetNote(id: "3", title: "Reading list", snippet: "Three articles saved from Safari", when: "Mon", pinned: false),
      WidgetNote(id: "4", title: "Trip to Porto", snippet: "Flights, hotel, things to see", when: "Sun", pinned: false),
      WidgetNote(id: "5", title: "Meeting notes", snippet: "Launch moves to March", when: "Fri", pinned: false),
    ],
    total: 122, reminders: 1, unread: 3, synced: "")

  func placeholder(in context: Context) -> NotesEntry { NotesEntry(date: .now, data: Self.sample) }
  func getSnapshot(in context: Context, completion: @escaping (NotesEntry) -> Void) {
    completion(NotesEntry(date: .now, data: readWidgetData() ?? (context.isPreview ? Self.sample : nil)))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<NotesEntry>) -> Void) {
    // The app asks for a reload whenever its notes change; this is only a fallback.
    completion(Timeline(entries: [NotesEntry(date: .now, data: readWidgetData())], policy: .after(.now.addingTimeInterval(1800))))
  }
}

// MARK: - Pieces

/// The small Notewell mark: a pen in a rounded accent square.
private struct Mark: View {
  let accent: Color
  var size: CGFloat = 20

  var body: some View {
    Image(systemName: "pencil.line")
      .font(.system(size: size * 0.55, weight: .bold))
      .foregroundStyle(.white)
      .frame(width: size, height: size)
      .background(accent, in: RoundedRectangle(cornerRadius: size * 0.3, style: .continuous))
      .widgetAccentable()
  }
}

/// A round button: soft accent circle with an accent symbol (`filled`: accent circle, white symbol).
private struct RoundButton: View {
  let symbol: String
  let url: URL
  let accent: Color
  var filled = false
  var size: CGFloat = 28

  var body: some View {
    Link(destination: url) {
      Image(systemName: symbol)
        .font(.system(size: size * 0.46, weight: .semibold))
        .foregroundStyle(filled ? Color.white : accent)
        .frame(width: size, height: size)
        .background(filled ? accent : accent.opacity(0.14), in: Circle())
        .widgetAccentable()
    }
  }
}

/// "Notewell" header: mark, name, compose button on the right.
private struct Header: View {
  let accent: Color
  var title = "Notewell"

  var body: some View {
    HStack(spacing: 6) {
      Mark(accent: accent)
      Text(title).font(.caption.weight(.semibold)).fontDesign(.rounded)
      Spacer(minLength: 4)
      RoundButton(symbol: "square.and.pencil", url: newNote, accent: accent, size: 26)
    }
  }
}

/// A small count capsule ("3 unread").
private struct Chip: View {
  let text: String
  var symbol: String? = nil
  let accent: Color

  var body: some View {
    HStack(spacing: 3) {
      if let symbol { Image(systemName: symbol).font(.system(size: 9, weight: .bold)) }
      Text(text).font(.caption2.weight(.semibold)).monospacedDigit()
    }
    .foregroundStyle(accent)
    .padding(.horizontal, 8)
    .padding(.vertical, 3)
    .background(accent.opacity(0.14), in: Capsule())
    .widgetAccentable()
  }
}

/// One note in a list: a bar (accent when pinned), title + time, snippet.
private struct NoteRow: View {
  let note: WidgetNote
  let accent: Color

  var body: some View {
    Link(destination: noteLink(note.id)) {
      HStack(alignment: .top, spacing: 8) {
        RoundedRectangle(cornerRadius: 1.5)
          .fill(note.pinned ? AnyShapeStyle(accent) : AnyShapeStyle(HierarchicalShapeStyle.quaternary))
          .frame(width: 3)
          .widgetAccentable(note.pinned)
        VStack(alignment: .leading, spacing: 1) {
          HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text(note.title).font(.subheadline.weight(.semibold)).lineLimit(1)
            Spacer(minLength: 4)
            Text(note.when).font(.caption2).foregroundStyle(.secondary)
          }
          Text(note.snippet.isEmpty ? " " : note.snippet)
            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
      }
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

/// Rows with hairlines between them.
private struct NoteRows: View {
  let notes: [WidgetNote]
  let accent: Color

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(Array(notes.enumerated()), id: \.element) { i, note in
        if i > 0 { Divider().opacity(0.6) }
        NoteRow(note: note, accent: accent)
      }
    }
  }
}

private struct NoData: View {
  let accent: Color

  var body: some View {
    VStack(spacing: 8) {
      Mark(accent: accent, size: 30)
      Text("Open Notewell to show your latest notes here.")
        .font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .widgetURL(openApp)
  }
}

/// The widget's own background: plain system background (removed by iOS on tinted / clear Home Screens).
private struct Backdrop: ViewModifier {
  func body(content: Content) -> some View {
    content.containerBackground(for: .widget) { Color(uiColor: .systemBackground) }
  }
}

private extension View {
  func notewellBackground() -> some View { modifier(Backdrop()) }
}

// MARK: - Latest notes (small · medium · large)

struct NotesView: View {
  @Environment(\.widgetFamily) private var family
  @Environment(\.colorScheme) private var scheme
  let entry: NotesEntry

  var body: some View {
    let accent = notewellAccent(entry.data, scheme)
    Group {
      if let data = entry.data, !data.notes.isEmpty {
        switch family {
        case .systemSmall: small(data, accent)
        case .systemMedium: medium(data, accent)
        default: large(data, accent)
        }
      } else {
        NoData(accent: accent)
      }
    }
    .fontDesign(.default)
    .notewellBackground()
  }

  private func small(_ data: WidgetData, _ accent: Color) -> some View {
    let note = data.notes[0]
    return VStack(alignment: .leading, spacing: 0) {
      Header(accent: accent)
      Text(note.title)
        .font(.headline).lineLimit(2)
        .padding(.top, 8)
      Text(note.snippet)
        .font(.caption).foregroundStyle(.secondary).lineLimit(3)
        .padding(.top, 2)
      Spacer(minLength: 4)
      HStack(spacing: 3) {
        if note.pinned {
          Image(systemName: "pin.fill").foregroundStyle(accent).widgetAccentable()
          Text("Pinned ·")
        }
        Text(note.when)
      }
      .font(.caption2).foregroundStyle(.secondary)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .widgetURL(noteLink(note.id))
  }

  private func medium(_ data: WidgetData, _ accent: Color) -> some View {
    HStack(alignment: .top, spacing: 14) {
      VStack(alignment: .leading, spacing: 0) {
        HStack(spacing: 6) {
          Mark(accent: accent)
          Text("Notewell").font(.caption.weight(.semibold)).fontDesign(.rounded)
        }
        Spacer(minLength: 4)
        Text("\(data.total)")
          .font(.system(size: 28, weight: .bold, design: .rounded)).monospacedDigit()
          .minimumScaleFactor(0.6).lineLimit(1)
        Text(data.total == 1 ? "note" : "notes").font(.caption).foregroundStyle(.secondary)
        HStack(spacing: 6) {
          if data.unread > 0 { Chip(text: "\(data.unread) unread", accent: accent) }
          RoundButton(symbol: "square.and.pencil", url: newNote, accent: accent, filled: true, size: 26)
        }
        .padding(.top, 6)
      }
      .frame(width: 104, alignment: .leading)
      .frame(maxHeight: .infinity, alignment: .topLeading)
      NoteRows(notes: Array(data.notes.prefix(3)), accent: accent)
        .frame(maxHeight: .infinity, alignment: .top)
    }
  }

  private func large(_ data: WidgetData, _ accent: Color) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 8) {
        Mark(accent: accent, size: 24)
        Text("Notewell").font(.headline).fontDesign(.rounded)
        Spacer(minLength: 4)
        RoundButton(symbol: "magnifyingglass", url: search, accent: accent, size: 30)
        RoundButton(symbol: "checklist", url: newChecklist, accent: accent, size: 30)
        RoundButton(symbol: "square.and.pencil", url: newNote, accent: accent, filled: true, size: 30)
      }
      HStack(spacing: 6) {
        Chip(text: "\(data.total) notes", accent: accent)
        if data.unread > 0 { Chip(text: "\(data.unread) unread", accent: accent) }
        if data.reminders > 0 {
          Chip(text: data.reminders == 1 ? "1 reminder" : "\(data.reminders) reminders", symbol: "bell.fill", accent: accent)
        }
        Spacer(minLength: 0)
      }
      NoteRows(notes: Array(data.notes.prefix(5)), accent: accent)
      Spacer(minLength: 0)
    }
  }
}

struct NotesWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "NotewellNotes", provider: NotesProvider()) { entry in
      NotesView(entry: entry)
    }
    .configurationDisplayName("Latest Notes")
    .description("Your newest notes, with counts and quick buttons.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}

// MARK: - Quick buttons (small · medium · Lock Screen)

struct QuickEntry: TimelineEntry {
  let date: Date
  /// Only for the accent colour.
  let data: WidgetData?
}

struct QuickProvider: TimelineProvider {
  func placeholder(in context: Context) -> QuickEntry { QuickEntry(date: .now, data: nil) }
  func getSnapshot(in context: Context, completion: @escaping (QuickEntry) -> Void) {
    completion(QuickEntry(date: .now, data: readWidgetData()))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<QuickEntry>) -> Void) {
    // Nothing changes over time; the app's reload (notes or accent changed) brings a new accent.
    completion(Timeline(entries: [QuickEntry(date: .now, data: readWidgetData())], policy: .never))
  }
}

/// A square action tile: accent circle with the symbol, label under it.
private struct ActionTile: View {
  let title: String
  let symbol: String
  let url: URL
  let accent: Color

  var body: some View {
    Link(destination: url) {
      VStack(spacing: 7) {
        Image(systemName: symbol)
          .font(.system(size: 16, weight: .semibold))
          .foregroundStyle(accent)
          .frame(width: 36, height: 36)
          .background(accent.opacity(0.14), in: Circle())
          .widgetAccentable()
        Text(title).font(.caption2.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(.fill.quaternary, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
  }
}

struct QuickView: View {
  @Environment(\.widgetFamily) private var family
  @Environment(\.colorScheme) private var scheme
  let entry: QuickEntry

  var body: some View {
    let accent = notewellAccent(entry.data, scheme)
    switch family {
    case .accessoryInline:
      Label("New note", systemImage: "square.and.pencil")
        .widgetURL(newNote)
        .containerBackground(.clear, for: .widget)
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        Image(systemName: "square.and.pencil").font(.title2.weight(.semibold))
      }
      .widgetURL(newNote)
      .containerBackground(.clear, for: .widget)
    case .accessoryRectangular:
      HStack(spacing: 8) {
        Image(systemName: "square.and.pencil").font(.title3.weight(.semibold))
        VStack(alignment: .leading) {
          Text("Notewell").font(.headline)
          Text("New note").font(.caption)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .widgetURL(newNote)
      .containerBackground(.clear, for: .widget)
    case .systemMedium:
      // Four buttons (Justin, 2026-12-09).
      HStack(spacing: 8) {
        ActionTile(title: "Notewell", symbol: "note.text", url: openApp, accent: accent)
        ActionTile(title: "New Note", symbol: "square.and.pencil", url: newNote, accent: accent)
        ActionTile(title: "Checklist", symbol: "checklist", url: newChecklist, accent: accent)
        ActionTile(title: "Search", symbol: "magnifyingglass", url: search, accent: accent)
      }
      .notewellBackground()
    default:
      VStack(alignment: .leading, spacing: 0) {
        Mark(accent: accent, size: 24)
        Spacer(minLength: 0)
        Image(systemName: "square.and.pencil")
          .font(.system(size: 22, weight: .semibold))
          .foregroundStyle(.white)
          .frame(width: 44, height: 44)
          .background(accent, in: Circle())
          .widgetAccentable()
        Text("New Note").font(.headline).padding(.top, 8)
        Text("Notewell").font(.caption).foregroundStyle(.secondary)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
      .widgetURL(newNote)
      .notewellBackground()
    }
  }
}

struct QuickWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "NotewellQuick", provider: QuickProvider()) { entry in
      QuickView(entry: entry)
    }
    .configurationDisplayName("Quick Note")
    .description("Open Notewell, start a note or a checklist, or search.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryInline, .accessoryCircular, .accessoryRectangular])
  }
}

// MARK: - Notewell + New Note (two tiles, medium)

struct PairView: View {
  @Environment(\.colorScheme) private var scheme
  let entry: QuickEntry

  var body: some View {
    let accent = notewellAccent(entry.data, scheme)
    HStack(spacing: 10) {
      Link(destination: openApp) { bigTile("Notewell", "Open notes", "note.text", accent, filled: false) }
      Link(destination: newNote) { bigTile("New Note", "Start writing", "square.and.pencil", accent, filled: true) }
    }
    .padding(12) // own margins (contentMarginsDisabled), a little tighter than the system's
    .notewellBackground()
  }

  private func bigTile(_ title: String, _ subtitle: String, _ symbol: String, _ accent: Color, filled: Bool) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Image(systemName: symbol)
        .font(.system(size: 18, weight: .semibold))
        .foregroundStyle(filled ? Color.white : accent)
        .frame(width: 38, height: 38)
        .background(filled ? accent : accent.opacity(0.14), in: Circle())
        .widgetAccentable()
      Spacer(minLength: 0)
      Text(title).font(.headline).fontDesign(.rounded)
      Text(subtitle).font(.caption).foregroundStyle(.secondary)
    }
    .padding(14)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    .background(.fill.quaternary, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
  }
}

struct PairWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "NotewellPair", provider: QuickProvider()) { entry in
      PairView(entry: entry)
    }
    .configurationDisplayName("Notewell + New Note")
    .description("Open Notewell, or start a new note.")
    .supportedFamilies([.systemMedium])
    .contentMarginsDisabled()
  }
}

@main
struct NotewellWidgets: WidgetBundle {
  var body: some Widget {
    NotesWidget()
    PairWidget()
    QuickWidget()
  }
}
