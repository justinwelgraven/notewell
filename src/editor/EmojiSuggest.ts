/**
 * ":" emoji suggestions (desktop): typing ":" at the start of a word and two letters ("thu", "heart") lists matching
 * emoji; ↑/↓ or ←/→ + Enter / Tab picks, Esc closes. Not on touch screens (the iPhone keyboard has its own emoji).
 * Times (10:30), addresses (https:) and smileys (":)") don't trigger it: ":" has to start a word and be followed by
 * two letters.
 *
 * Smileys become emoji when followed by a space, like WhatsApp / Skype: ":D " → "😀 ", "(Y) " → "👍 " (list below).
 * Backspace right after undoes it (TipTap's undoInputRule). Only as a word of its own, never in code.
 */
import { Extension, InputRule } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion, { type SuggestionProps } from "@tiptap/suggestion";
import { emojiNow, loadEmoji, rememberEmoji, searchEmoji, type Emoji } from "../lib/emoji";

const touch = typeof window !== "undefined" && window.matchMedia?.("(hover: none)").matches;

/** Smileys → emoji (case matters only where it changes the meaning: ":D" yes, ":d" no). */
export const EMOTICONS: Record<string, string> = {
  ":)": "🙂", ":-)": "🙂", "(:": "🙂",
  ":D": "😀", ":-D": "😀", "XD": "😆", "xD": "😆",
  ";)": "😉", ";-)": "😉",
  ":(": "🙁", ":-(": "🙁",
  ":'(": "😢", ":,(": "😢",
  ":P": "😛", ":-P": "😛", ":p": "😛", ":-p": "😛",
  ":O": "😮", ":-O": "😮", ":o": "😮", ":-o": "😮",
  ":*": "😘", ":-*": "😘",
  ":|": "😐", ":-|": "😐",
  ":/": "😕", ":-/": "😕",
  ":S": "😖", ":-S": "😖", ":s": "😖",
  "B)": "😎", "B-)": "😎",
  "^^": "😊", "^_^": "😊",
  "<3": "❤️", "</3": "💔",
  "(Y)": "👍", "(y)": "👍", "(N)": "👎", "(n)": "👎",
};

const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** Longest first, so ":-D" wins over ":-". */
const EMOTICON_RE = new RegExp(
  `(?:^|\\s)(${Object.keys(EMOTICONS).sort((a, b) => b.length - a.length).map(escape).join("|")}) $`,
);

export const EmojiSuggest = Extension.create({
  name: "emojiSuggest",
  addInputRules() {
    if (touch) return [];
    return [
      new InputRule({
        find: EMOTICON_RE,
        handler: ({ state, range, match }) => {
          if (state.doc.resolve(range.from).parent.type.name === "codeBlock") return null;
          if (state.selection.$from.marks().some((m) => m.type.name === "code")) return null;
          const smiley = match[1];
          const emoji = EMOTICONS[smiley];
          if (!emoji) return null;
          // The match may start with the space before the smiley: keep that, replace smiley + typed space.
          const start = range.to - smiley.length - 1;
          state.tr.insertText(`${emoji} `, start, range.to);
        },
      }),
    ];
  },
  addProseMirrorPlugins() {
    if (touch) return [];
    return [
      Suggestion<Emoji>({
        editor: this.editor,
        pluginKey: new PluginKey("emojiSuggest"),
        char: ":",
        allowSpaces: false,
        allow: ({ state, range }) => state.doc.resolve(range.from).parent.type.name !== "codeBlock",
        items: async ({ query }) => {
          if (!/^[a-z][a-z0-9_+-]/i.test(query)) return [];
          const set = emojiNow() ?? (await loadEmoji());
          return searchEmoji(set, query, 8);
        },
        command: ({ editor, range, props }) => {
          rememberEmoji(props.char);
          editor.chain().focus().deleteRange(range).insertContent(props.char).run();
        },
        render: () => {
          let el: HTMLDivElement | null = null;
          let props: SuggestionProps<Emoji> | null = null;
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
              b.className = `nl-pop-item emoji-item${i === active ? " is-active" : ""}`;
              const c = document.createElement("span");
              c.className = "emoji-char";
              c.textContent = item.char;
              const n = document.createElement("span");
              n.className = "emoji-name";
              n.textContent = item.name;
              b.append(c, n);
              b.addEventListener("mousedown", (e) => {
                e.preventDefault();
                props?.command(item);
              });
              el!.appendChild(b);
            });
            el.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
            const rect = props.clientRect?.();
            if (rect) {
              const w = 240;
              el.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - w - 8))}px`;
              const h = el.offsetHeight || 260;
              const below = rect.bottom + 6;
              el.style.top = `${below + h > window.innerHeight - 8 ? Math.max(8, rect.top - h - 6) : below}px`;
            }
          };
          const close = () => {
            el?.remove();
            el = null;
          };
          return {
            onStart: (p) => {
              props = p;
              active = 0;
              el = document.createElement("div");
              el.className = "nl-pop slash-pop emoji-pop";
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
                close();
                return true;
              }
              if (event.key === "ArrowDown" || event.key === "ArrowRight") active = (active + 1) % n;
              else if (event.key === "ArrowUp" || event.key === "ArrowLeft") active = (active - 1 + n) % n;
              else if (event.key === "Enter" || event.key === "Tab") {
                props.command(props.items[active]);
                return true;
              } else return false;
              draw();
              return true;
            },
            onExit: close,
          };
        },
      }),
    ];
  },
});
