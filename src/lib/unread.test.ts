import { describe, expect, it } from "vitest";
import { findSavedPage, pageTitle, samePage, savedPageNote } from "./unread";

describe("samePage", () => {
  it("ignores www, trailing slash, fragment and case", () => {
    expect(samePage("https://www.Example.com/a/#top", "http://example.com/a")).toBe(true);
  });
  it("keeps the query (different articles)", () => {
    expect(samePage("https://example.com/read?id=1", "https://example.com/read?id=2")).toBe(false);
  });
});

describe("saved pages", () => {
  it("makes a card note titled after the page", () => {
    const n = savedPageNote("https://example.com/post", "A post", "nb1", 5);
    expect(n.title).toBe("A post");
    expect(n.notebookId).toBe("nb1");
    expect(n.content?.content?.[0]).toMatchObject({ type: "linkPreview", attrs: { url: "https://example.com/post", status: "loading" } });
  });
  it("uses the site name when there's no title, and a player for YouTube", () => {
    expect(pageTitle("https://www.example.com/x", "  ")).toBe("example.com");
    const yt = savedPageNote("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "Video", "nb1", 5);
    expect(yt.content?.content?.[0]?.type).toBe("embed");
  });
  it("finds an earlier save of the same page, not one in the trash", () => {
    const a = savedPageNote("https://example.com/post", "A", "nb1", 1);
    const trashed = { ...savedPageNote("https://example.com/other", "B", "nb1", 1), trashedAt: 2 };
    expect(findSavedPage([a, trashed], "https://www.example.com/post/")?.id).toBe(a.id);
    expect(findSavedPage([a, trashed], "https://example.com/other")).toBeUndefined();
  });
});
