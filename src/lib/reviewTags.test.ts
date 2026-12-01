import { describe, expect, it } from "vitest";
import { choiceFromTags, emptyChoice, isReviewed, isSchemeTag, normalizeOption, rowOptions, tagsFromChoice, targetCollection, toggleLimited } from "./reviewTags";

describe("review tags", () => {
  it("knows its own tags and leaves others alone", () => {
    expect(isSchemeTag("g/hiphop")).toBe(true);
    expect(isSchemeTag("m/upbeat")).toBe(true);
    expect(isSchemeTag("e/high")).toBe(true);
    expect(isSchemeTag("★5")).toBe(true);
    expect(isSchemeTag("x/not-useful")).toBe(true);
    expect(isSchemeTag("k/trailer")).toBe(true);
    expect(isSchemeTag("nike")).toBe(false);
    expect(isSchemeTag("client/brief-2025")).toBe(false);
  });

  it("a link counts as reviewed once it has a genre or is marked not useful", () => {
    expect(isReviewed({ tags: [] })).toBe(false);
    expect(isReviewed({ tags: ["nike", "m/upbeat"] })).toBe(false);
    expect(isReviewed({ tags: ["g/hiphop"] })).toBe(true);
    expect(isReviewed({ tags: ["x/not-useful"] })).toBe(true);
  });

  it("choice ↔ tags round trip", () => {
    const c = { genres: ["hiphop", "trap"], moods: ["upbeat"], kinds: ["commercial", "automotive"], energy: "high", rating: 4, sfx: true, mix: true };
    const tags = tagsFromChoice(c);
    expect(tags).toEqual(["g/hiphop", "g/trap", "m/upbeat", "k/commercial", "k/automotive", "e/high", "★4", "s/sfx", "s/mix"]);
    expect(choiceFromTags([...tags, "nike"])).toEqual(c);
    expect(tagsFromChoice(emptyChoice())).toEqual([]);
  });

  it("at most two genres: the oldest choice drops off", () => {
    let g: string[] = [];
    g = toggleLimited(g, "pop", 2);
    g = toggleLimited(g, "rock", 2);
    g = toggleLimited(g, "house", 2);
    expect(g).toEqual(["rock", "house"]);
    expect(toggleLimited(g, "rock", 2)).toEqual(["house"]);
  });

  it("ratings are scheme tags; a link keeps one rating", () => {
    expect(isSchemeTag("★1")).toBe(true);
    expect(choiceFromTags(["★3"]).rating).toBe(3);
    expect(choiceFromTags([]).rating).toBe(null);
    expect(tagsFromChoice({ ...emptyChoice(), rating: 5 })).toEqual(["★5"]);
  });

  it("5 stars go to AAA (even with a note); 1–4 stars or a note go to Read; otherwise nowhere", () => {
    expect(targetCollection(5, false)).toBe("AAA");
    expect(targetCollection(5, true)).toBe("AAA");
    expect(targetCollection(4, true)).toBe("Read");
    expect(targetCollection(3, false)).toBe("Read");
    expect(targetCollection(1, false)).toBe("Read");
    expect(targetCollection(null, true)).toBe("Read");
    expect(targetCollection(null, false)).toBe(null);
  });

  it("your own options: typed names become tags, and existing Raindrop tags show up in their row", () => {
    expect(normalizeOption("  Lo-fi Beats ")).toBe("lo-fi-beats");
    expect(normalizeOption("g/Drum & Bass")).toBe("drum-bass");
    expect(normalizeOption("Bossa Nova!")).toBe("bossa-nova");
    const opts = rowOptions("genres", ["g/drum-bass", "m/sad", "nike", "g/hiphop"], ["afrobeat"]);
    expect(opts.slice(-2)).toEqual(["afrobeat", "drum-bass"]); // own ones after the built-in list, A–Z
    expect(opts.filter((o) => o === "hiphop")).toHaveLength(1); // no duplicates of built-ins
    expect(rowOptions("moods", ["m/sad"])).toContain("sad");
    expect(choiceFromTags(["g/drum-bass", "k/podcast"])).toMatchObject({ genres: ["drum-bass"], kinds: ["podcast"] });
  });
});
