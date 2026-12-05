/**
 * Dates in a note: type "@" and pick a day ("@tom", "@fri", "@24 dec", "@in 3 days") → an inline date chip.
 * The chip stores "YYYY-MM-DD" and reads "Sat, Dec 5"; today is green, past days grey. Clicking it opens a
 * small menu: change the date, set the note's reminder for that day (event "notewell:remind-on", App),
 * or turn it back into text. Parsing lives in src/lib/dates.ts.
 */
import { Node, mergeAttributes, type Editor } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion, { type SuggestionProps } from "@tiptap/suggestion";
import { type DateOption, dateLabel, dateOptions, dayFirst, relativeDay } from "../lib/dates";

let openMenu: HTMLElement | null = null;
const closeMenu = () => {
  openMenu?.remove();
  openMenu = null;
};

function chipMenu(editor: Editor, anchor: HTMLElement, date: string, getPos: () => number | undefined) {
  closeMenu();
  const menu = document.createElement("div");
  menu.className = "nl-pop date-menu";
  const head = document.createElement("div");
  head.className = "date-menu-head";
  head.textContent = `${dateLabel(date)} · ${relativeDay(date).text}`;
  const input = document.createElement("input");
  input.type = "date";
  input.value = date;
  input.className = "date-menu-input";
  input.addEventListener("change", () => {
    const pos = getPos();
    if (pos == null || !input.value) return;
    editor.chain().focus().command(({ tr }) => {
      tr.setNodeMarkup(pos, undefined, { date: input.value });
      return true;
    }).run();
    closeMenu();
  });
  const button = (text: string, run: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "nl-pop-item";
    b.textContent = text;
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", () => {
      run();
      closeMenu();
    });
    return b;
  };
  menu.append(
    head,
    input,
    button("Remind me that day (9:00)", () => window.dispatchEvent(new CustomEvent("notewell:remind-on", { detail: date }))),
    button("Change to text", () => {
      const pos = getPos();
      if (pos != null) editor.chain().focus().insertContentAt({ from: pos, to: pos + 1 }, dateLabel(date)).run();
    }),
  );
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  const w = 230;
  menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  const h = menu.offsetHeight || 150;
  menu.style.top = `${r.bottom + 6 + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;
  openMenu = menu;
  const away = (e: Event) => {
    if (openMenu !== menu) return document.removeEventListener("pointerdown", away, true);
    if (!menu.contains(e.target as globalThis.Node)) {
      closeMenu();
      document.removeEventListener("pointerdown", away, true);
    }
  };
  setTimeout(() => document.addEventListener("pointerdown", away, true));
}

const suggestionKey = new PluginKey("dateSuggestion");

export const DateChip = Node.create({
  name: "dateChip",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { date: { default: null, renderHTML: () => ({}) } };
  },

  parseHTML() {
    return [{ tag: "time[data-date-chip]", getAttrs: (el) => ({ date: (el as HTMLElement).getAttribute("datetime") }) }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["time", mergeAttributes(HTMLAttributes, { "data-date-chip": "", datetime: node.attrs.date, class: "date-chip" }), dateLabel(node.attrs.date)];
  },

  renderText({ node }) {
    return dateLabel(node.attrs.date);
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement("time");
      dom.className = "date-chip";
      dom.contentEditable = "false";
      const date: string = node.attrs.date;
      const { days, text } = relativeDay(date);
      dom.dateTime = date;
      if (days === 0) dom.classList.add("is-today");
      else if (days < 0) dom.classList.add("is-past");
      dom.textContent = dateLabel(date);
      dom.title = text;
      dom.addEventListener("mousedown", (e) => e.preventDefault());
      dom.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (editor.isEditable) chipMenu(editor, dom, date, () => (typeof getPos === "function" ? getPos() : undefined));
      });
      return { dom, destroy: () => openMenu && closeMenu() };
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const dmy = dayFirst();
    return [
      Suggestion<DateOption>({
        editor,
        pluginKey: suggestionKey,
        char: "@",
        allowSpaces: true,
        allow: ({ state, range }) => state.doc.resolve(range.from).parent.type.name !== "codeBlock" && range.to - range.from <= 22,
        items: ({ query }) => dateOptions(query, new Date(), dmy),
        command: ({ editor: ed, range, props }) => {
          ed.chain().focus().insertContentAt(range, [{ type: "dateChip", attrs: { date: props.date } }, { type: "text", text: " " }]).run();
        },
        render: () => {
          let el: HTMLDivElement | null = null;
          let props: SuggestionProps<DateOption> | null = null;
          let active = 0;
          const draw = () => {
            if (!el || !props) return;
            const items = props.items;
            el.style.display = items.length ? "" : "none";
            if (!items.length) return;
            active = Math.min(active, items.length - 1);
            el.innerHTML = "";
            items.forEach((item, i) => {
              const b = document.createElement("button");
              b.type = "button";
              b.className = `nl-pop-item slash-item${i === active ? " is-active" : ""}`;
              const t = document.createElement("span");
              t.className = "slash-title";
              t.textContent = item.label;
              const h = document.createElement("span");
              h.className = "slash-hint";
              h.textContent = item.label === dateLabel(item.date) ? relativeDay(item.date).text : dateLabel(item.date);
              b.append(t, h);
              b.addEventListener("mousedown", (e) => {
                e.preventDefault();
                props?.command(item);
              });
              el!.appendChild(b);
            });
            const rect = props.clientRect?.();
            if (rect) {
              const w = 240;
              el.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - w - 8))}px`;
              const h = el.offsetHeight || 260;
              el.style.top = `${rect.bottom + 6 + h > window.innerHeight - 8 ? Math.max(8, rect.top - h - 6) : rect.bottom + 6}px`;
            }
          };
          return {
            onStart: (p) => {
              props = p;
              active = 0;
              el = document.createElement("div");
              el.className = "nl-pop slash-pop date-pop";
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
