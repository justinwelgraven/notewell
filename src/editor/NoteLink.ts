/**
 * Links between notes. Type "[[" and pick a note: an inline link that shows the target's current
 * title and opens it on click. The note stores the target's id (and its title at the time, as a
 * fallback if the target is later deleted).
 * When Raindrop.io is connected, the same list also shows matching saved links; picking one inserts a
 * link card (linkPreview with raindropId) and adds "Notewell: <note title>" to the bookmark's note.
 */
import { Node, mergeAttributes } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import Suggestion, { type SuggestionProps } from "@tiptap/suggestion";
import { PluginKey } from "@tiptap/pm/state";
import { type Bookmark, collectionNames, noteLinkInRaindrop, raindropConnected, searchBookmarks } from "../lib/raindrop";

export interface LinkTarget {
  id: string;
  title: string;
  trashed: boolean;
}

/** App tells the editor which notes exist (for the "[[" list and live titles). */
let source: () => LinkTarget[] = () => [];
let currentNoteId: string | null = null;
export function setNoteLinkSource(fn: () => LinkTarget[]) {
  source = fn;
}
export function setCurrentNoteForLinks(id: string | null) {
  currentNoteId = id;
}
export function currentNoteForLinks(): string | null {
  return currentNoteId;
}

/** Puts a saved Raindrop.io link in the note as a link card, and notes the link back in Raindrop.io. */
function insertBookmark(props: SuggestionProps<LinkTarget>, bm: Bookmark, collection: string | null) {
  props.editor
    .chain()
    .focus()
    .insertContentAt(props.range, {
      type: "linkPreview",
      attrs: {
        url: bm.link,
        title: bm.title,
        description: bm.excerpt || null,
        image: bm.cover,
        siteName: bm.domain,
        favicon: null,
        status: "ready",
        raindropId: bm.id,
        collection,
      },
    })
    .run();
  const title = currentNoteId ? (source().find((n) => n.id === currentNoteId)?.title ?? "") : "";
  void noteLinkInRaindrop(bm.id, title);
}
const titleOf = (id: string, fallback: string) => {
  const t = source().find((n) => n.id === id);
  return t ? t.title.trim() || "Untitled" : fallback || "Missing note";
};

/** Ids of the notes a note body links to (cached per note body, which never changes in place). */
const cache = new WeakMap<object, string[]>();
export function linkedNoteIds(content: JSONContent | null): string[] {
  if (!content) return [];
  let ids = cache.get(content);
  if (!ids) {
    const out = new Set<string>();
    const walk = (n: JSONContent) => {
      if (n.type === "noteLink" && n.attrs?.id) out.add(n.attrs.id);
      n.content?.forEach(walk);
    };
    walk(content);
    ids = [...out];
    cache.set(content, ids);
  }
  return ids;
}

const suggestionKey = new PluginKey("noteLinkSuggestion");

export const NoteLink = Node.create({
  name: "noteLink",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { id: { default: null }, title: { default: "" } };
  },

  parseHTML() {
    return [{ tag: "a[data-note-link]", getAttrs: (el) => ({ id: (el as HTMLElement).dataset.noteLink, title: (el as HTMLElement).textContent }) }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["a", mergeAttributes(HTMLAttributes, { "data-note-link": node.attrs.id, class: "note-link" }), titleOf(node.attrs.id, node.attrs.title)];
  },

  renderText({ node }) {
    return titleOf(node.attrs.id, node.attrs.title);
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("a");
      dom.className = "note-link";
      dom.contentEditable = "false";
      const missing = !source().some((n) => n.id === node.attrs.id);
      if (missing) dom.classList.add("is-missing");
      dom.textContent = titleOf(node.attrs.id, node.attrs.title);
      dom.title = missing ? "This note no longer exists" : "Open note";
      dom.addEventListener("mousedown", (e) => e.preventDefault());
      dom.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!missing) window.dispatchEvent(new CustomEvent("notewell:open-note", { detail: node.attrs.id }));
      });
      return { dom };
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      Suggestion<LinkTarget>({
        editor,
        pluginKey: suggestionKey,
        char: "[[",
        allowSpaces: true,
        startOfLine: false,
        items: ({ query }) => {
          const q = query.trim().toLowerCase();
          return source()
            .filter((n) => !n.trashed && n.id !== currentNoteId && (n.title || "Untitled").toLowerCase().includes(q))
            .sort((a, b) => Number(!(a.title || "").toLowerCase().startsWith(q)) - Number(!(b.title || "").toLowerCase().startsWith(q)))
            .slice(0, 8);
        },
        command: ({ editor: ed, range, props }) => {
          ed.chain()
            .focus()
            .insertContentAt(range, [
              { type: "noteLink", attrs: { id: props.id, title: props.title.trim() || "Untitled" } },
              { type: "text", text: " " },
            ])
            .run();
        },
        render: () => {
          let el: HTMLDivElement | null = null;
          let notes: LinkTarget[] = [];
          let links: Bookmark[] = [];
          let names = new Map<number, string>();
          let linkState: "off" | "loading" | "ready" | "error" = "off";
          let linkError = "";
          let linkQuery: string | null = null;
          let timer: ReturnType<typeof setTimeout> | undefined;
          let seq = 0;
          let active = 0;
          let props: SuggestionProps<LinkTarget> | null = null;
          type Row = { kind: "note"; note: LinkTarget } | { kind: "link"; link: Bookmark };
          const rows = (): Row[] => [
            ...notes.map((note) => ({ kind: "note" as const, note })),
            ...links.map((link) => ({ kind: "link" as const, link })),
          ];
          const choose = (row: Row) => {
            if (!props) return;
            if (row.kind === "note") props.command(row.note);
            else insertBookmark(props, row.link, names.get(row.link.collectionId) ?? null);
          };
          /** Saved links are searched in Raindrop.io (debounced; only the newest answer is shown). */
          const searchLinks = (query: string) => {
            if (!raindropConnected()) {
              linkState = "off";
              return;
            }
            if (query === linkQuery) return;
            linkQuery = query;
            clearTimeout(timer);
            linkState = "loading";
            const mine = ++seq;
            timer = setTimeout(() => {
              Promise.all([searchBookmarks(query), collectionNames().catch(() => names)])
                .then(([found, n]) => {
                  if (mine !== seq) return;
                  links = found.slice(0, 6);
                  names = n;
                  linkState = "ready";
                  draw();
                })
                .catch((e) => {
                  if (mine !== seq) return;
                  links = [];
                  linkState = "error";
                  linkError = e instanceof Error ? e.message : "Couldn't reach Raindrop.io";
                  draw();
                });
            }, 250);
          };
          const heading = (text: string) => {
            const head = document.createElement("div");
            head.className = "nl-pop-head";
            head.textContent = text;
            el!.appendChild(head);
          };
          const draw = () => {
            if (!el || !props) return;
            const all = rows();
            active = Math.min(active, Math.max(0, all.length - 1));
            el.innerHTML = "";
            if (notes.length) heading("Link to note");
            else if (linkState === "off") heading("No matching notes");
            all.forEach((row, i) => {
              if (row.kind === "link" && i === notes.length) heading("Saved links · Raindrop.io");
              const b = document.createElement("button");
              b.type = "button";
              b.className = `nl-pop-item${i === active ? " is-active" : ""}${row.kind === "link" ? " is-link" : ""}`;
              if (row.kind === "note") b.textContent = row.note.title.trim() || "Untitled";
              else {
                const t = document.createElement("span");
                t.className = "nl-pop-title";
                t.textContent = row.link.title;
                const sub = document.createElement("span");
                sub.className = "nl-pop-sub";
                const col = names.get(row.link.collectionId);
                sub.textContent = col ? `${row.link.domain} · ${col}` : row.link.domain;
                b.append(t, sub);
              }
              b.addEventListener("mousedown", (e) => {
                e.preventDefault();
                choose(row);
              });
              el!.appendChild(b);
            });
            if (linkState !== "off" && !links.length) {
              heading("Saved links · Raindrop.io");
              const msg = document.createElement("div");
              msg.className = "nl-pop-note";
              msg.textContent =
                linkState === "loading" ? "Searching…" : linkState === "error" ? linkError : "No matching saved links";
              el.appendChild(msg);
            }
            const rect = props.clientRect?.();
            if (rect) {
              const w = 300;
              el.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - w - 8))}px`;
              const below = rect.bottom + 6;
              const h = el.offsetHeight || 200;
              el.style.top = `${below + h > window.innerHeight - 8 ? Math.max(8, rect.top - h - 6) : below}px`;
            }
          };
          return {
            onStart: (p) => {
              props = p;
              notes = p.items;
              active = 0;
              el = document.createElement("div");
              el.className = "nl-pop";
              document.body.appendChild(el);
              searchLinks(p.query.trim());
              draw();
            },
            onUpdate: (p) => {
              props = p;
              notes = p.items;
              searchLinks(p.query.trim());
              draw();
            },
            onKeyDown: ({ event }) => {
              if (event.key === "Escape") {
                el?.remove();
                el = null;
                return true;
              }
              const all = rows();
              if (!all.length) return false;
              if (event.key === "ArrowDown") active = (active + 1) % all.length;
              else if (event.key === "ArrowUp") active = (active - 1 + all.length) % all.length;
              else if (event.key === "Enter" || event.key === "Tab") {
                choose(all[active]);
                return true;
              } else return false;
              draw();
              return true;
            },
            onExit: () => {
              clearTimeout(timer);
              seq++;
              el?.remove();
              el = null;
            },
          };
        },
      }),
    ];
  },
});
