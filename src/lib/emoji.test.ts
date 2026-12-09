import { beforeAll, describe, expect, it } from "vitest";
import { loadEmoji, searchEmoji, type EmojiSet } from "./emoji";

let set: EmojiSet;
beforeAll(async () => {
  set = await loadEmoji();
});

describe("emoji search", () => {
  it("finds by name start first", () => {
    expect(searchEmoji(set, "thumbs")[0].char).toBe("👍");
  });
  it("finds by search word", () => {
    expect(searchEmoji(set, "happy").map((e) => e.char)).toContain("😀");
  });
  it("needs every word, accepts underscores", () => {
    const hits = searchEmoji(set, "red_heart").map((e) => e.char);
    expect(hits).toContain("❤️");
    expect(searchEmoji(set, "zzzqqq")).toHaveLength(0);
  });
});
