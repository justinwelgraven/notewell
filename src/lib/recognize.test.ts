import { describe, expect, it } from "vitest";
import { tidy } from "./recognize";
import { attachmentHit } from "./search";
import { attachmentText } from "../editor/NoteFile";
import type { Note } from "../types";

const note = (content: unknown, text = ""): Note =>
  ({ id: "n", title: "Receipts", text, content, thumb: null, notebookId: "nb", tags: [], starred: false, trashedAt: null, createdAt: 0, updatedAt: 0 }) as unknown as Note;

describe("text in attachments", () => {
  const content = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Taxes 2026" }] },
      { type: "noteImage", attrs: { id: "a", text: "INVOICE 0042\nHarbour Café — total € 18,50" } },
      { type: "noteAudio", attrs: { id: "b", name: "meeting.m4a", transcript: "We agreed to move the launch to March." } },
      { type: "noteFile", attrs: { id: "c", name: "lease.pdf", mime: "application/pdf", text: "Rental agreement for the flat" } },
    ],
  };

  it("is searchable", () => {
    const t = attachmentText(content);
    expect(t).toContain("INVOICE 0042");
    expect(t).toContain("launch to March");
    expect(t).toContain("Rental agreement");
  });

  it("says where a word was found", () => {
    expect(attachmentHit(note(content, "Taxes 2026"), ["cafe"])).toMatchObject({ kind: "picture" });
    expect(attachmentHit(note(content, "Taxes 2026"), ["launch"])).toMatchObject({ kind: "recording", name: "meeting.m4a" });
    expect(attachmentHit(note(content, "Taxes 2026"), ["rental"])).toMatchObject({ kind: "PDF", name: "lease.pdf" });
    // Words in the text itself: the normal snippet is shown.
    expect(attachmentHit(note(content, "Taxes 2026"), ["taxes"])).toBeNull();
    expect(attachmentHit(note(content, "Taxes 2026"), ["nothing"])).toBeNull();
  });

  it("tidies recognized text", () => {
    expect(tidy("  Hello   world \r\n\r\n second\tline ")).toBe("Hello world\nsecond line");
  });
});
