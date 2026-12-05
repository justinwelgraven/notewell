/**
 * Dates typed after "@" in a note ("@tomorrow", "@fri", "@24 dec", "@in 3 days", "@2027-01-15").
 * Pure functions (tested in dates.test.ts); the editor node is src/editor/DateChip.ts.
 * Dates are kept as "YYYY-MM-DD" (a calendar day, no time zone).
 */

export interface DateOption {
  date: string;
  label: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function fromIso(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getMonth() === +m[2] - 1 ? d : null;
}
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

const WEEKDAYS = [
  ["sunday", "zondag"],
  ["monday", "maandag"],
  ["tuesday", "dinsdag"],
  ["wednesday", "woensdag"],
  ["thursday", "donderdag"],
  ["friday", "vrijdag"],
  ["saturday", "zaterdag"],
];
const MONTHS = [
  ["january", "januari"],
  ["february", "februari"],
  ["march", "maart", "mrt"],
  ["april"],
  ["may", "mei"],
  ["june", "juni"],
  ["july", "juli"],
  ["august", "augustus"],
  ["september"],
  ["october", "oktober", "okt"],
  ["november"],
  ["december"],
];
const monthOf = (w: string) => (w.length < 3 ? -1 : MONTHS.findIndex((names) => names.some((n) => n.startsWith(w))));

/** How a date chip reads: "Fri, Dec 5" (the year only when it isn't this year). */
export function dateLabel(iso: string, today = new Date()): string {
  const d = fromIso(iso);
  if (!d) return iso;
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
  });
}

/** "Today" / "Tomorrow" / "Yesterday" / "In 3 days" / "2 days ago", for the chip's tooltip and colour. */
export function relativeDay(iso: string, today = new Date()): { days: number; text: string } {
  const d = fromIso(iso);
  if (!d) return { days: 0, text: "" };
  const days = Math.round((d.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000);
  const text = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday" : days > 0 ? `In ${days} days` : `${-days} days ago`;
  return { days, text };
}

/** Whether this device writes dates day-first (24/12) or month-first (12/24). */
export function dayFirst(): boolean {
  try {
    const parts = new Intl.DateTimeFormat().formatToParts(new Date(2026, 11, 24));
    return parts.findIndex((p) => p.type === "day") < parts.findIndex((p) => p.type === "month");
  } catch {
    return true;
  }
}

/** The choices shown for what was typed after "@" (empty = the usual ones). */
export function dateOptions(query: string, today = new Date(), dmy = true): DateOption[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  const at = (d: Date, label?: string): DateOption => ({ date: isoDay(d), label: label ?? dateLabel(isoDay(d), today) });
  const nextWeekday = (wd: number, skipWeek = false) => {
    let n = (wd - today.getDay() + 7) % 7 || 7;
    if (skipWeek) n += 7;
    return addDays(today, n);
  };
  const base = [at(today, "Today"), at(addDays(today, 1), "Tomorrow"), at(addDays(today, -1), "Yesterday")];
  if (!q) return [...base, ...[1, 2, 3, 4, 5].map((n) => at(addDays(today, n + 1))), at(addDays(today, 7), "In a week")];

  const out: DateOption[] = [];
  const push = (o: DateOption | null) => {
    if (o && !out.some((x) => x.date === o.date)) out.push(o);
  };
  for (const o of base) if (o.label.toLowerCase().startsWith(q)) push(o);
  if ("vandaag".startsWith(q)) push(base[0]);
  if ("morgen".startsWith(q)) push(base[1]);
  if ("gisteren".startsWith(q)) push(base[2]);

  // Weekdays: "fri", "next fri", "volgende vrijdag".
  const nxt = /^(next|volgende) (.+)$/.exec(q);
  const wdWord = nxt ? nxt[2] : q;
  if (wdWord.length >= 2) {
    WEEKDAYS.forEach((names, wd) => {
      if (names.some((n) => n.startsWith(wdWord))) push(at(nextWeekday(wd, !!nxt)));
    });
  }

  // "in 3 days", "in 2 weeks", "in 1 month", Dutch "over 3 dagen".
  const rel = /^(in|over) (\d{1,3}) ?(d|da|day|days|dag|dagen|w|we|wee|week|weeks|weken|m|mo|mon|month|months|maand|maanden)?$/.exec(q);
  if (rel) {
    const n = +rel[2];
    const unit = rel[3] ?? "d";
    if (unit.startsWith("w")) push(at(addDays(today, n * 7)));
    else if (unit.startsWith("m")) push(at(new Date(today.getFullYear(), today.getMonth() + n, today.getDate())));
    else push(at(addDays(today, n)));
  }

  // Numbers: 2027-01-15, 24/12, 24-12-2027, 24.12.27 (day-first or month-first as this device writes dates).
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(q);
  if (iso) push(make(+iso[1], +iso[2] - 1, +iso[3]));
  const num = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(q);
  if (num) {
    const [a, b] = [+num[1], +num[2]];
    const [day, month] = dmy ? [a, b] : [b, a];
    push(make(num[3] ? fullYear(+num[3]) : null, month - 1, day));
  }

  // Month names: "24 dec", "dec 24", "december 24 2027", "24 december".
  const words = q.split(" ");
  const nums = words.filter((w) => /^\d{1,4}$/.test(w)).map(Number);
  const monthWords = words.filter((w) => !/^\d+$/.test(w));
  if (monthWords.length === 1 && nums.length >= 1 && nums.length <= 2) {
    const m = monthOf(monthWords[0].replace(/[.,]$/, ""));
    const day = nums.find((n) => n >= 1 && n <= 31);
    const year = nums.find((n) => n !== day);
    if (m >= 0 && day) push(make(year ? fullYear(year) : null, m, day));
  }
  return out.slice(0, 8);

  function make(year: number | null, month: number, day: number): DateOption | null {
    if (month < 0 || month > 11 || day < 1 || day > 31) return null;
    let y = year ?? today.getFullYear();
    let d = new Date(y, month, day);
    if (d.getMonth() !== month) return null;
    // Without a year, a day more than ~2 months back means next year's ("@5 jan" in December).
    if (year === null && d < addDays(today, -60)) d = new Date(++y, month, day);
    return at(d);
  }
}

const fullYear = (y: number) => (y < 100 ? 2000 + y : y);
