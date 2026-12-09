// Notewell's widgets (iPhone app): quick ways in, no note contents — those would need an App Group to share data,
// which AltStore's free signing may not provide. Each opens a notewell:// link; the app (Rust RunEvent::Opened →
// src/App.tsx openFromLink) creates the note, starts a checklist or opens search.
//
// Added to the Xcode project by scripts/add-ios-widgets.rb in the iOS workflow (the project is generated in CI).

import SwiftUI
import WidgetKit

private let newNote = URL(string: "notewell://new")!
private let newChecklist = URL(string: "notewell://checklist")!
private let search = URL(string: "notewell://search")!
/// Just opens the app where you left off (the page ignores actions it doesn't know).
private let openApp = URL(string: "notewell://open")!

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

/// A button-like tile for the medium widget.
private struct Tile: View {
  let title: String
  let symbol: String

  var body: some View {
    VStack(spacing: 8) {
      Image(systemName: symbol).font(.title2.weight(.semibold))
      Text(title).font(.caption.weight(.semibold)).lineLimit(1)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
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
      HStack(spacing: 10) {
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
    .description("Start a note or a checklist, or search your notes.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
  }
}

/// Two tiles side by side (medium size = two small widgets wide): left opens Notewell, right starts a new note.
struct PairView: View {
  var body: some View {
    HStack(spacing: 10) {
      Link(destination: openApp) {
        VStack(alignment: .leading, spacing: 6) {
          Image(systemName: "note.text").font(.title.weight(.semibold))
          Spacer(minLength: 0)
          Text("Notewell").font(.headline)
          Text("Open notes").font(.caption).foregroundStyle(.secondary)
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
      }
      Link(destination: newNote) {
        VStack(alignment: .leading, spacing: 6) {
          Image(systemName: "square.and.pencil").font(.title.weight(.semibold))
          Spacer(minLength: 0)
          Text("New Note").font(.headline)
          Text("Start writing").font(.caption).foregroundStyle(.secondary)
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
      }
    }
    .padding(12) // own margins (contentMarginsDisabled), a little tighter than the system's
    .containerBackground(.background, for: .widget)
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
    PairWidget()
    QuickWidget()
  }
}
