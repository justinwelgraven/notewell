/**
 * Focus mode: the top-level block holding the cursor gets the class "has-cursor"; styles.css dims every
 * other block while the app is in focus mode (.app.is-focus), so the paragraph being written stands out.
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const FocusDim = Extension.create({
  name: "focusDim",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("focusDim"),
        props: {
          decorations: (state) => {
            const $h = state.selection.$head;
            if ($h.depth < 1) return null;
            const from = $h.before(1);
            const node = state.doc.nodeAt(from);
            if (!node) return null;
            return DecorationSet.create(state.doc, [Decoration.node(from, from + node.nodeSize, { class: "has-cursor" })]);
          },
        },
      }),
    ];
  },
});
