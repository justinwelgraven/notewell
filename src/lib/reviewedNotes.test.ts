import { describe, expect, it } from "vitest";
import { findReviewNote, mediaOf, reviewContent, reviewDescription, reviewedAsLinks, reviewNoteTags } from "./reviewedNotes";
import { isSchemeTag } from "./reviewTags";
import type { Bookmark } from "./raindrop";
import type { Note } from "../types";

const yt: Bookmark = {
  id: 101,
  title: "Great ad",
  link: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  excerpt: "",
  cover: "https://i.ytimg.com/x.jpg",
  domain: "youtube.com",
  collectionId: -1,
  note: "Review: tight drums\nNotewell: Old note line",
  tags: ["client-x", "in-notewell", "g/old"],
  created: "2026-11-01T10:00:00Z",
};
const site: Bookmark = { ...yt, id: 102, link: "https://example.com/case", title: "Case study", note: "", tags: [] };

describe("review notes", () => {
  it("description drops Notewell lines and the Review: prefix", () => {
    expect(reviewDescription(yt)).toBe("tight drums");
  });
  it("tags: the link's own tags plus the review's, without bookkeeping tags", () => {
    expect(reviewNoteTags(yt, ["g/hip-hop", "★4", "x/not-for-review", "in-notewell"], isSchemeTag)).toEqual(["client-x", "g/hip-hop", "★4"]);
  });
  it("videos get a player, other links a card; both carry the link's id", () => {
    const v = reviewContent(yt, "line one\n\nline two");
    expect(v.content?.[0].type).toBe("embed");
    expect(mediaOf(v)?.raindropId).toBe(101);
    expect(v.content?.filter((n) => n.type === "paragraph").length).toBe(3); // 2 lines + the blank between
    const c = reviewContent(site, "");
    expect(c.content?.[0].type).toBe("linkPreview");
    expect(mediaOf(c)?.raindropId).toBe(102);
  });
  it("finds the note again and turns notes back into links for Find references", () => {
    const note: Note = {
      id: "n1", title: "Great ad", content: reviewContent(yt, "x"), text: "x", thumb: null, notebookId: "rev",
      tags: ["g/hip-hop", "★5"], starred: true, trashedAt: null, createdAt: 1, updatedAt: 1,
    };
    const other: Note = { ...note, id: "n2", notebookId: "elsewhere" };
    expect(findReviewNote([other, note], "rev", 101)?.id).toBe("n1");
    expect(findReviewNote([note], "rev", 999)).toBeUndefined();
    const { links, noteFor } = reviewedAsLinks([note, other], "rev");
    expect(links.map((l) => [l.id, l.link, l.tags])).toEqual([[101, yt.link, ["g/hip-hop", "★5"]]]);
    expect(noteFor.get(101)).toBe("n1");
  });
});
