import { describe, expect, it } from "vitest";
import { dateOptions, relativeDay } from "./dates";

const today = new Date(2026, 11, 5); // Saturday 5 Dec 2026
const dates = (q: string, dmy = true) => dateOptions(q, today, dmy).map((o) => o.date);

describe("dateOptions", () => {
  it("offers the usual days when nothing is typed", () => {
    expect(dates("").slice(0, 3)).toEqual(["2026-12-05", "2026-12-06", "2026-12-04"]);
  });
  it("understands words", () => {
    expect(dates("tom")).toEqual(["2026-12-06"]);
    expect(dates("morgen")).toEqual(["2026-12-06"]);
    expect(dates("fri")).toEqual(["2026-12-11"]);
    expect(dates("next fri")).toEqual(["2026-12-18"]);
    expect(dates("sat")).toEqual(["2026-12-12"]);
    expect(dates("in 3 days")).toEqual(["2026-12-08"]);
    expect(dates("in 2 weeks")).toEqual(["2026-12-19"]);
  });
  it("understands numbers and month names", () => {
    expect(dates("24/12")).toEqual(["2026-12-24"]);
    expect(dates("12/24", false)).toEqual(["2026-12-24"]);
    expect(dates("2027-01-15")).toEqual(["2027-01-15"]);
    expect(dates("dec 24")).toEqual(["2026-12-24"]);
    expect(dates("5 jan")).toEqual(["2027-01-05"]);
    expect(dates("3 mrt 2028")).toEqual(["2028-03-03"]);
    expect(dates("31/2")).toEqual([]);
    expect(dates("hello there")).toEqual([]);
  });
  it("says how far away a day is", () => {
    expect(relativeDay("2026-12-06", today).text).toBe("Tomorrow");
    expect(relativeDay("2026-12-01", today).days).toBe(-4);
  });
});
