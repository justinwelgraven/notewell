import { describe, expect, it } from "vitest";
import { fold, matchesSearch, parseSearch } from "./search";
import type { Note, Notebook } from "../types";

const nbs: Notebook[] = [
  { id: "r", name: "Reviewed", createdAt: 0 },
  { id: "w", name: "Client work", createdAt: 0 },
];
const note = (p: Partial<Note>): Note => ({
  id: "n", title: "", content: null, text: "", thumb: null, notebookId: "w", tags: [], starred: false,
  trashedAt: null, createdAt: 0, updatedAt: 0, ...p,
});

describe("search box", () => {
  it("folds accents and case", () => expect(fold("Café ÉCLAIR")).toBe("cafe eclair"));
  it("parses words, quotes and filters", () => {
    expect(parseSearch(`sneaker "slow mo" tag:#g/rock notebook:"Client work" is:starred http://x.com`)).toEqual({
      words: ["sneaker", "slow mo", "http://x.com"],
      tags: ["g/rock"],
      notebook: "client work",
      is: ["starred"],
    });
  });
  it("all words must appear, in any order, accent-insensitive", () => {
    const n = note({ title: "Café plan", text: "drums and bass" });
    expect(matchesSearch(n, parseSearch("bass cafe"), nbs)).toBe(true);
    expect(matchesSearch(n, parseSearch("bass guitar"), nbs)).toBe(false);
  });
  it("tag, notebook and is: filters", () => {
    const n = note({ tags: ["g/rock", "★5"], notebookId: "r", starred: true });
    expect(matchesSearch(n, parseSearch("tag:g/rock"), nbs)).toBe(true);
    expect(matchesSearch(n, parseSearch("tag:g"), nbs)).toBe(true); // whole group
    expect(matchesSearch(n, parseSearch("tag:g/ro"), nbs)).toBe(false);
    expect(matchesSearch(n, parseSearch("notebook:rev is:starred"), nbs)).toBe(true);
    expect(matchesSearch(n, parseSearch("nb:client"), nbs)).toBe(false);
    expect(matchesSearch(n, parseSearch("is:pinned"), nbs)).toBe(false);
  });
});
