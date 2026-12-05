/**
 * "/" menu: typing "/" at the start of a line or after a space opens a list of things to insert.
 * Typing filters it ("/tab" → Table), ↑/↓ + Enter picks, Esc closes. Pictures, audio and web links ask
 * EditorPane (event "notewell:insert" with "image" | "audio" | "file" | "url"); "Link to note" starts "[[".
 */
import { Extension, type Editor, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion, { type SuggestionProps } from "@tiptap/suggestion";
import { insertTable } from "./TableTools";
import { insertToggle } from "./Toggle";

interface Item {
  title: string;
  hint: string;
  keywords: string;
  run: (editor: Editor, range: Range) => void;
}

const ask = (kind: "image" | "audio" | "file" | "url") => window.dispatchEvent(new CustomEvent("notewell:insert", { detail: kind }));

const ITEMS: Item[] = [
  { title: "Text", hint: "Plain paragraph", keywords: "paragraph normal plain", run: (e, r) => e.chain().focus().deleteRange(r).setParagraph().run() },
  { title: "Large header", hint: "H1", keywords: "heading h1 title", run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 1 }).run() },
  { title: "Medium header", hint: "H2", keywords: "heading h2 subtitle", run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 2 }).run() },
  { title: "Small header", hint: "H3", keywords: "heading h3", run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 3 }).run() },
  { title: "Bulleted list", hint: "• item", keywords: "bullet list ul unordered", run: (e, r) => e.chain().focus().deleteRange(r).toggleBulletList().run() },
  { title: "Numbered list", hint: "1. item", keywords: "number ordered list ol", run: (e, r) => e.chain().focus().deleteRange(r).toggleOrderedList().run() },
  { title: "Checklist", hint: "☐ to-do", keywords: "todo task check box", run: (e, r) => e.chain().focus().deleteRange(r).toggleTaskList().run() },
  { title: "Table", hint: "3 × 3", keywords: "table grid rows columns", run: (e, r) => { e.chain().focus().deleteRange(r).run(); insertTable(e); } },
  { title: "Toggle block", hint: "▸ hide / show", keywords: "toggle collapse details fold accordion", run: (e, r) => { e.chain().focus().deleteRange(r).run(); insertToggle(e); } },
  { title: "Picture", hint: "From your files", keywords: "image photo picture", run: (e, r) => { e.chain().focus().deleteRange(r).run(); ask("image"); } },
  { title: "Audio clip", hint: "From your files", keywords: "audio sound recording mp3", run: (e, r) => { e.chain().focus().deleteRange(r).run(); ask("audio"); } },
  { title: "File or PDF", hint: "Attach a file", keywords: "file pdf attachment document upload attach", run: (e, r) => { e.chain().focus().deleteRange(r).run(); ask("file"); } },
  { title: "Web link card", hint: "Paste an address", keywords: "url link bookmark embed youtube", run: (e, r) => { e.chain().focus().deleteRange(r).run(); ask("url"); } },
  { title: "Date", hint: "@ today, tomorrow…", keywords: "date day today tomorrow calendar when", run: (e, r) => e.chain().focus().deleteRange(r).insertContent("@").run() },
  { title: "Link to note", hint: "[[", keywords: "note link reference raindrop saved", run: (e, r) => e.chain().focus().deleteRange(r).insertContent("[[").run() },
  { title: "Quote", hint: "❝", keywords: "blockquote quote citation", run: (e, r) => e.chain().focus().deleteRange(r).setBlockquote().run() },
  { title: "Code block", hint: "</>", keywords: "code pre monospace", run: (e, r) => e.chain().focus().deleteRange(r).setCodeBlock().run() },
  { title: "Divider", hint: "———", keywords: "divider line rule hr separator", run: (e, r) => e.chain().focus().deleteRange(r).setHorizontalRule().run() },
];

function filter(query: string): Item[] {
  const q = query.toLowerCase().trim();
  if (!q) return ITEMS;
  const starts = ITEMS.filter((i) => i.title.toLowerCase().startsWith(q));
  const rest = ITEMS.filter((i) => !starts.includes(i) && `${i.title} ${i.keywords}`.toLowerCase().includes(q));
  return [...starts, ...rest];
}

export const SlashMenu = Extension.create({
  name: "slashMenu",
  addProseMirrorPlugins() {
    return [
      Suggestion<Item>({
        editor: this.editor,
        pluginKey: new PluginKey("slashMenu"),
        char: "/",
        allowSpaces: false,
        allow: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          return $from.parent.type.name !== "codeBlock";
        },
        items: ({ query }) => filter(query),
        command: ({ editor, range, props }) => props.run(editor, range),
        render: () => {
          let el: HTMLDivElement | null = null;
          let props: SuggestionProps<Item> | null = null;
          let active = 0;
          const draw = () => {
            if (!el || !props) return;
            const items = props.items;
            if (!items.length) {
              el.style.display = "none";
              return;
            }
            el.style.display = "";
            active = Math.min(active, items.length - 1);
            el.innerHTML = "";
            items.forEach((item, i) => {
              const b = document.createElement("button");
              b.type = "button";
              b.className = `nl-pop-item slash-item${i === active ? " is-active" : ""}`;
              const t = document.createElement("span");
              t.className = "slash-title";
              t.textContent = item.title;
              const h = document.createElement("span");
              h.className = "slash-hint";
              h.textContent = item.hint;
              b.append(t, h);
              b.addEventListener("mousedown", (e) => {
                e.preventDefault();
                props?.command(item);
              });
              el!.appendChild(b);
            });
            el.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
            const rect = props.clientRect?.();
            if (rect) {
              const w = 260;
              el.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - w - 8))}px`;
              const h = el.offsetHeight || 300;
              const below = rect.bottom + 6;
              el.style.top = `${below + h > window.innerHeight - 8 ? Math.max(8, rect.top - h - 6) : below}px`;
            }
          };
          return {
            onStart: (p) => {
              props = p;
              active = 0;
              el = document.createElement("div");
              el.className = "nl-pop slash-pop";
              document.body.appendChild(el);
              draw();
            },
            onUpdate: (p) => {
              props = p;
              active = 0;
              draw();
            },
            onKeyDown: ({ event }) => {
              if (!props || !el || el.style.display === "none") return false;
              const n = props.items.length;
              if (event.key === "Escape") {
                el.remove();
                el = null;
                return true;
              }
              if (event.key === "ArrowDown") active = (active + 1) % n;
              else if (event.key === "ArrowUp") active = (active - 1 + n) % n;
              else if (event.key === "Enter" || event.key === "Tab") {
                props.command(props.items[active]);
                return true;
              } else return false;
              draw();
              return true;
            },
            onExit: () => {
              el?.remove();
              el = null;
            },
          };
        },
      }),
    ];
  },
});
