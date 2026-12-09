// Notewell's widgets (iPhone app). Every tap opens a notewell:// link; the app (NotewellNativePlugin `receive` → the
// page's openFromLink) creates the note, starts a checklist, opens search or a note.
//
// "Latest notes" reads what the app last wrote to the shared App Group (NotewellNativePlugin `writeWidgetData`): the
// newest notes plus counts. The group comes from AltStore's re-signing (scripts/ios-app-group.sh); without it the
// widget says to open Notewell instead of showing notes.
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

// MARK: - Timeline

struct NotesEntry: TimelineEntry {
  let date: Date
  let data: WidgetData?
}

struct NotesProvider: TimelineProvider {
  private static let sample = WidgetData(
    notes: [
      WidgetNote(id: "1", title: "Groceries", snippet: "Milk, bread, coffee beans", when: "10:24", pinned: true),
      WidgetNote(id: "2", title: "Project ideas", snippet: "Widgets with the latest notes", when: "Yesterday", pinned: false),
      WidgetNote(id: "3", title: "Reading list", snippet: "Three articles saved from Safari", when: "Mon", pinned: false),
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

/// A button-like tile.
private struct Tile: View {
  let title: String
  let symbol: String

  var body: some View {
    VStack(spacing: 8) {
      Image(systemName: symbol).font(.title3.weight(.semibold))
      Text(title).font(.caption2.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
  }
}

private struct NoteLine: View {
  let note: WidgetNote
  var lines = 1

  var body: some View {
    Link(destination: noteLink(note.id)) {
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 4) {
          if note.pinned { Image(systemName: "pin.fill").font(.caption2).foregroundStyle(.secondary) }
          Text(note.title).font(.subheadline.weight(.semibold)).lineLimit(1)
          Spacer(minLength: 4)
          Text(note.when).font(.caption2).foregroundStyle(.secondary)
        }
        if !note.snippet.isEmpty {
          Text(note.snippet).font(.caption).foregroundStyle(.secondary).lineLimit(lines)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

private struct NoData: View {
  var body: some View {
    VStack(spacing: 6) {
      Image(systemName: "note.text").font(.title2)
      Text("Open Notewell to show your latest notes here.")
        .font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .widgetURL(openApp)
  }
}

private struct Stat: View {
  let value: Int
  let label: String

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text("\(value)").font(.title3.weight(.bold)).monospacedDigit()
      Text(label).font(.caption2).foregroundStyle(.secondary)
    }
  }
}

// MARK: - Latest notes (small · medium · large)

struct NotesView: View {
  @Environment(\.widgetFamily) private var family
  let entry: NotesEntry

  var body: some View {
    Group {
      if let data = entry.data, !data.notes.isEmpty {
        switch family {
        case .systemSmall: small(data)
        case .systemMedium: medium(data)
        default: large(data)
        }
      } else {
        NoData()
      }
    }
    .containerBackground(.background, for: .widget)
  }

  private func small(_ data: WidgetData) -> some View {
    let note = data.notes[0]
    return VStack(alignment: .leading, spacing: 4) {
      HStack {
        Image(systemName: "note.text").font(.caption.weight(.semibold))
        Spacer()
        Text(note.when).font(.caption2).foregroundStyle(.secondary)
      }
      Text(note.title).font(.headline).lineLimit(2)
      Text(note.snippet).font(.caption).foregroundStyle(.secondary).lineLimit(4)
      Spacer(minLength: 0)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .widgetURL(noteLink(note.id))
  }

  private func medium(_ data: WidgetData) -> some View {
    HStack(alignment: .top, spacing: 12) {
      VStack(alignment: .leading, spacing: 8) {
        ForEach(data.notes.prefix(3), id: \.self) { NoteLine(note: $0) }
        Spacer(minLength: 0)
      }
      Link(destination: newNote) {
        Image(systemName: "square.and.pencil")
          .font(.title3.weight(.semibold))
          .frame(width: 44, height: 44)
          .background(.fill.tertiary, in: Circle())
      }
    }
  }

  private func large(_ data: WidgetData) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(alignment: .firstTextBaseline) {
        Text("Notewell").font(.headline)
        Spacer()
        if !data.synced.isEmpty { Text(data.synced).font(.caption2).foregroundStyle(.secondary) }
      }
      HStack(spacing: 18) {
        Stat(value: data.total, label: "Notes")
        Stat(value: data.unread, label: "Unread")
        Stat(value: data.reminders, label: "Reminders")
      }
      Divider()
      VStack(alignment: .leading, spacing: 9) {
        ForEach(data.notes.prefix(5), id: \.self) { NoteLine(note: $0) }
      }
      Spacer(minLength: 0)
      HStack(spacing: 8) {
        Link(destination: newNote) { Tile(title: "New Note", symbol: "square.and.pencil") }
        Link(destination: newChecklist) { Tile(title: "Checklist", symbol: "checklist") }
        Link(destination: search) { Tile(title: "Search", symbol: "magnifyingglass") }
      }
      .frame(height: 54)
    }
  }
}

struct NotesWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "NotewellNotes", provider: NotesProvider()) { entry in
      NotesView(entry: entry)
    }
    .configurationDisplayName("Latest Notes")
    .description("Your newest notes, with counts and quick buttons in the large size.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}

// MARK: - Quick buttons (small · medium · Lock Screen)

struct QuickEntry: TimelineEntry {
  let date: Date
}

struct QuickProvider: TimelineProvider {
  func placeholder(in context: Context) -> QuickEntry { QuickEntry(date: .now) }
  func getSnapshot(in context: Context, completion: @escaping (QuickEntry) -> Void) {
    completion(QuickEntry(date: .now))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<QuickEntry>) -> Void) {
    // Nothing changes over time: one entry, never refreshed.
    completion(Timeline(entries: [QuickEntry(date: .now)], policy: .never))
  }
}

struct QuickView: View {
  @Environment(\.widgetFamily) private var family
  let entry: QuickEntry

  var body: some View {
    switch family {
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
        Link(destination: openApp) { Tile(title: "Notewell", symbol: "note.text") }
        Link(destination: newNote) { Tile(title: "New Note", symbol: "square.and.pencil") }
        Link(destination: newChecklist) { Tile(title: "Checklist", symbol: "checklist") }
        Link(destination: search) { Tile(title: "Search", symbol: "magnifyingglass") }
      }
      .containerBackground(.background, for: .widget)
    default:
      VStack(alignment: .leading, spacing: 6) {
        Image(systemName: "square.and.pencil").font(.title.weight(.semibold))
        Spacer(minLength: 0)
        Text("New Note").font(.headline)
        Text("Notewell").font(.caption).foregroundStyle(.secondary)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
      .widgetURL(newNote)
      .containerBackground(.background, for: .widget)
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
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
  }
}

// MARK: - Notewell + New Note (two tiles, medium)

struct PairView: View {
  var body: some View {
    HStack(spacing: 10) {
      Link(destination: openApp) { bigTile("Notewell", "Open notes", "note.text") }
      Link(destination: newNote) { bigTile("New Note", "Start writing", "square.and.pencil") }
    }
    .padding(12) // own margins (contentMarginsDisabled), a little tighter than the system's
    .containerBackground(.background, for: .widget)
  }

  private func bigTile(_ title: String, _ subtitle: String, _ symbol: String) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Image(systemName: symbol).font(.title.weight(.semibold))
      Spacer(minLength: 0)
      Text(title).font(.headline)
      Text(subtitle).font(.caption).foregroundStyle(.secondary)
    }
    .padding(14)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
  }
}

struct PairWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "NotewellPair", provider: QuickProvider()) { _ in
      PairView()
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
