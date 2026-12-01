import { describe, expect, it } from "vitest";
import type { Bookmark } from "./raindrop";
import { duplicateKey, findDuplicates, isoWeek } from "./reviewScan";

const bm = (id: number, link: string): Bookmark => ({
  id,
  title: `L${id}`,
  link,
  excerpt: "",
  cover: null,
  domain: "",
  collectionId: 0,
  note: "",
  tags: [],
  created: "",
});

describe("duplicates", () => {
  it("one YouTube video, many link shapes", () => {
    const keys = [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
      "https://youtu.be/dQw4w9WgXcQ?si=abc",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/shorts/dQw4w9WgXcQ",
    ].map(duplicateKey);
    expect(new Set(keys).size).toBe(1);
  });

  it("Vimeo by id; other sites by address without www / query / trailing slash", () => {
    expect(duplicateKey("https://vimeo.com/76979871")).toBe(duplicateKey("https://player.vimeo.com/video/76979871"));
    expect(duplicateKey("https://www.example.com/spot/?utm=x")).toBe(duplicateKey("https://example.com/spot"));
    expect(duplicateKey("https://example.com/a")).not.toBe(duplicateKey("https://example.com/b"));
  });

  it("groups only the real duplicates", () => {
    const groups = findDuplicates([
      bm(1, "https://youtu.be/aaaaaaaaaaa"),
      bm(2, "https://www.youtube.com/watch?v=aaaaaaaaaaa"),
      bm(3, "https://youtu.be/bbbbbbbbbbb"),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].map((b) => b.id)).toEqual([1, 2]);
  });
});

describe("week", () => {
  it("ISO week numbers", () => {
    expect(isoWeek(new Date(2026, 0, 1))).toBe("2026-W01");
    expect(isoWeek(new Date(2026, 11, 1))).toBe("2026-W49");
  });
});

import { formatTime, timesIn } from "./playerControl";
describe("moments", () => {
  it("formats and finds times in a note", () => {
    expect(formatTime(12.7)).toBe("0:12");
    expect(formatTime(3723)).toBe("1:02:03");
    expect(timesIn("0:12 great riser — drop at 1:05, again 0:12; 1:02:03 end; not 12:345 or 2026")).toEqual([
      { label: "0:12", seconds: 12 },
      { label: "1:05", seconds: 65 },
      { label: "1:02:03", seconds: 3723 },
    ]);
  });
});
