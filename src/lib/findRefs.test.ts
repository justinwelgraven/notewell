import { describe, expect, it } from "vitest";
import type { Bookmark } from "./raindrop";
import { emptyFilter, findReferences, isEmptyFilter } from "./findRefs";

const bm = (id: number, tags: string[], created = "2026-01-01", title = `L${id}`): Bookmark => ({
  id,
  title,
  link: `https://youtu.be/${id}`,
  excerpt: "",
  cover: null,
  domain: "youtube.com",
  collectionId: 0,
  note: "",
  tags,
  created,
});

const links = [
  bm(1, ["g/hiphop", "m/upbeat", "k/commercial", "t/automotive", "★5"]),
  bm(2, ["g/hiphop", "m/dark", "k/trailer", "★3"]),
  bm(3, ["g/trap", "m/upbeat", "k/commercial", "s/mix", "★4"], "2026-02-01"),
  bm(4, ["g/hiphop", "m/upbeat", "x/not-useful"]),
  bm(5, ["g/pop", "m/upbeat"], "2026-03-01", "Nike spring spot"),
];
const ids = (f: Partial<ReturnType<typeof emptyFilter>>) => findReferences(links, { ...emptyFilter(), ...f }).map((b) => b.id);

describe("find references", () => {
  it("OR within a row, AND across rows; best rated first", () => {
    expect(ids({ genres: ["hiphop", "trap"], moods: ["upbeat"] })).toEqual([1, 3]);
  });
  it("never shows links marked not useful", () => {
    expect(ids({ genres: ["hiphop"] })).not.toContain(4);
  });
  it("minimum rating and extras", () => {
    expect(ids({ minRating: 4 })).toEqual([1, 3]);
    expect(ids({ mix: true })).toEqual([3]);
  });
  it("old k/<subject> tags count as subject; words search title too", () => {
    expect(ids({ subjects: ["automotive"] })).toEqual([1]);
    expect(findReferences([bm(9, ["k/automotive"])], { ...emptyFilter(), subjects: ["automotive"] })).toHaveLength(1);
    expect(ids({ text: "nike" })).toEqual([5]);
  });
  it("no filter = everything except not useful, rated first then newest", () => {
    expect(isEmptyFilter(emptyFilter())).toBe(true);
    expect(ids({})).toEqual([1, 3, 2, 5]);
  });
});
