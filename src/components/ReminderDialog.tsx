import { useState } from "react";

/** A date for an <input type="datetime-local"> (local time, no seconds). */
function toLocalInput(t: number): string {
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function at(daysFromNow: number, hour: number): number {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
}

/** Quick choices, worked out when the dialog opens. */
function quickChoices(): [string, number][] {
  const now = new Date();
  const laterToday = new Date(now.getTime() + 3 * 3600_000);
  laterToday.setMinutes(0, 0, 0);
  const daysToMonday = ((8 - now.getDay()) % 7) || 7;
  return [
    ["Later today", laterToday.getTime()],
    ["Tomorrow 9:00", at(1, 9)],
    ["Next Monday 9:00", at(daysToMonday, 9)],
    ["In a week", at(7, 9)],
  ];
}

/** Set, change or remove a note's reminder. */
export default function ReminderDialog({
  title,
  current,
  onSet,
  onCancel,
}: {
  title: string;
  current: number | null;
  onSet: (at: number | null) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(toLocalInput(current ?? at(1, 9)));
  const chosen = new Date(value).getTime();
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal" role="dialog" aria-label="Reminder">
        <h2>{current ? "Change reminder" : "Remind me"}</h2>
        <p className="modal-message">“{title.trim() || "Untitled"}”</p>
        <div className="reminder-quick">
          {quickChoices().map(([label, t]) => (
            <button key={label} className="review-chip" onClick={() => onSet(t)}>
              {label}
            </button>
          ))}
        </div>
        <label className="modal-label">Or pick a date and time</label>
        <input className="modal-input" type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
        <div className="modal-actions">
          {current && (
            <button className="btn btn-secondary reminder-remove" onClick={() => onSet(null)}>
              Remove reminder
            </button>
          )}
          <button className="btn btn-secondary" onClick={onCancel}>Cancel</button>
          <button className="btn btn-primary" disabled={!Number.isFinite(chosen)} onClick={() => onSet(chosen)}>
            Set reminder
          </button>
        </div>
      </div>
    </div>
  );
}
