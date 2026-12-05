/**
 * Templates: every note in the notebook "Templates" is a template (Evernote-style), so templates sync and
 * are edited like any note. "New from template" copies one into the current notebook; {{date}}, {{time}}
 * and {{weekday}} in its title or text become today's values.
 */
import type { JSONContent } from "@tiptap/core";
import type { Note, Notebook } from "../types";

export const TEMPLATES = "Templates";

export function templatesNotebook(notebooks: Notebook[]): Notebook | undefined {
  return notebooks.find((b) => b.name.trim().toLowerCase() === TEMPLATES.toLowerCase());
}

/** The templates, by title. */
export function templatesOf(notes: Note[], notebooks: Notebook[]): Note[] {
  const nb = templatesNotebook(notebooks);
  if (!nb) return [];
  return notes
    .filter((n) => n.notebookId === nb.id && n.trashedAt === null)
    .sort((a, b) => (a.title || "Untitled").localeCompare(b.title || "Untitled"));
}

/** "{{date}}" → "5 December 2026", "{{time}}" → "14:05", "{{weekday}}" → "Saturday" (in the device's language). */
export function fillPlaceholders(text: string, now = new Date()): string {
  return text
    .replace(/\{\{\s*date\s*\}\}/gi, now.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }))
    .replace(/\{\{\s*time\s*\}\}/gi, now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }))
    .replace(/\{\{\s*weekday\s*\}\}/gi, now.toLocaleDateString(undefined, { weekday: "long" }));
}

/** A copy of the template's content with the placeholders filled in. */
export function fillContent(node: JSONContent | null, now = new Date()): JSONContent | null {
  if (!node) return node;
  const copy: JSONContent = { ...node };
  if (typeof copy.text === "string") copy.text = fillPlaceholders(copy.text, now);
  if (copy.content) copy.content = copy.content.map((c) => fillContent(c, now)!);
  if (copy.attrs) copy.attrs = { ...copy.attrs };
  return copy;
}
