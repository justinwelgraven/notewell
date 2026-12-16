/**
 * A readable copy of a web page for "Save to Notewell" (Unread): the article without menus, ads and pictures, as
 * note blocks (Mozilla's Readability, the engine of Firefox Reader View). Kept in a closed toggle under the card,
 * so the note stays tidy, the text is searchable and it's still there if the page goes away.
 * Loaded on demand (App imports this module only when a page is saved).
 */
import { Readability } from "@mozilla/readability";
import { getSchema, type JSONContent } from "@tiptap/core";
import { DOMParser as PMDOMParser, type Schema } from "@tiptap/pm/model";
import { editorExtensions } from "../editor/extensions";
import { fetchHtml } from "./recognize";

export interface ReadableCopy {
  /** The toggle block holding the copy. */
  block: JSONContent;
  text: string;
}

let schema: Schema | null = null;

/** Articles shorter than this aren't worth a copy (a video page, a shop, a sign-in wall). */
const MIN_CHARS = 500;

export async function readableCopy(url: string): Promise<ReadableCopy | null> {
  const page = await fetchHtml(url);
  return readableFromHtml(page.html, page.url);
}

export function readableFromHtml(html: string, url: string): ReadableCopy | null {
  // An inert document: nothing in it loads or runs.
  const doc = new DOMParser().parseFromString(html, "text/html");
  const base = doc.createElement("base");
  base.href = url;
  doc.head.prepend(base);
  const article = new Readability(doc, { charThreshold: MIN_CHARS }).parse();
  const plain = (article?.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!article?.content || plain.length < MIN_CHARS) return null;

  const box = doc.createElement("div");
  box.innerHTML = article.content;
  // Text only: pictures, players and drawings would need fetching (and Notewell keeps pictures on the device).
  box.querySelectorAll("img, picture, video, audio, iframe, svg, canvas, object, embed, form, button, noscript, style").forEach((el) => el.remove());

  schema ??= getSchema(editorExtensions);
  const body = PMDOMParser.fromSchema(schema).parse(box).toJSON() as JSONContent;
  const blocks = (body.content ?? []).filter((b) => !(b.type === "paragraph" && !b.content?.length));
  if (!blocks.length) return null;
  // "#word" in the article must not become a tag of the note (Hashtags): a word joiner after the # stops that.
  const defuse = (n: JSONContent) => {
    if (n.type === "text" && n.text) n.text = n.text.replace(/#(?=\p{L})/gu, "#⁠");
    n.content?.forEach(defuse);
  };
  blocks.forEach(defuse);

  const words = plain.split(" ").length;
  const minutes = Math.max(1, Math.round(words / 220));
  const by = [article.byline?.trim(), article.siteName?.trim()].filter(Boolean).join(" · ");
  const summary = `Readable copy · ${minutes} min read${by ? ` · ${by}` : ""}`;
  return {
    block: {
      type: "details",
      attrs: { open: false },
      content: [
        { type: "detailsSummary", content: [{ type: "text", text: summary.slice(0, 160) }] },
        { type: "detailsContent", content: blocks },
      ],
    },
    text: plain,
  };
}
