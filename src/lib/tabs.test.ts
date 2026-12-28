import { describe, expect, it } from "vitest";
import { closeTab, followSelection, moveTab } from "./tabs";

describe("note tabs", () => {
  it("shows a picked note in the active tab", () => {
    expect(followSelection(["a", "b", "c"], "b", "x", false)).toEqual(["a", "x", "c"]);
  });
  it("goes to the note's own tab when it has one", () => {
    expect(followSelection(["a", "b"], "a", "b", false)).toEqual(["a", "b"]);
    expect(followSelection(["a", "b"], "a", "b", true)).toEqual(["a", "b"]);
  });
  it("adds a new tab right after the active one", () => {
    expect(followSelection(["a", "b"], "a", "x", true)).toEqual(["a", "x", "b"]);
  });
  it("starts with one tab", () => {
    expect(followSelection([], null, "a", false)).toEqual(["a"]);
  });
  it("closing the active tab goes right, else left; the last one stays", () => {
    expect(closeTab(["a", "b", "c"], "b", "b")).toEqual({ ids: ["a", "c"], active: "c" });
    expect(closeTab(["a", "b"], "b", "b")).toEqual({ ids: ["a"], active: "a" });
    expect(closeTab(["a", "b"], "a", "b")).toEqual({ ids: ["a"], active: "a" });
    expect(closeTab(["a"], "a", "a")).toEqual({ ids: ["a"], active: "a" });
  });
  it("moves a tab", () => {
    expect(moveTab(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
  });
});
