import { describe, expect, it } from "vitest";
import { choiceFromTags, emptyChoice, isReviewed, isSchemeTag, tagsFromChoice, toggleLimited } from "./reviewTags";

describe("review tags", () => {
  it("knows its own tags and leaves others alone", () => {
    expect(isSchemeTag("g/hiphop")).toBe(true);
    expect(isSchemeTag("m/upbeat")).toBe(true);
    expect(isSchemeTag("e/high")).toBe(true);
    expect(isSchemeTag("★5")).toBe(true);
    expect(isSchemeTag("x/not-useful")).toBe(true);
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
    const c = { genres: ["hiphop", "trap"], moods: ["upbeat"], energy: "high", star: true, sfx: true };
    const tags = tagsFromChoice(c);
    expect(tags).toEqual(["g/hiphop", "g/trap", "m/upbeat", "e/high", "★5", "s/sfx"]);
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
});
