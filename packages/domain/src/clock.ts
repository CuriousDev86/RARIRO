/**
 * Event clocks on invoices. Time is HH:MM. Date is DD:MM:YY (also accepts / and -).
 * The job date on the invoice is the default day when an event has no stored date.
 */

export function parseEventTime(raw: string): { hours: number; minutes: number } | null {
  const match = raw.trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return { hours, minutes };
}

export function formatEventTime(hours: number, minutes: number): string {
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function parseEventDate(raw: string): string | null {
  const value = raw.trim();
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const uk = value.match(/^(\d{1,2})[:./-](\d{1,2})[:./-](\d{2}|\d{4})$/);
  if (!uk) return null;
  const day = Number(uk[1]);
  const month = Number(uk[2]);
  let year = Number(uk[3]);
  if (uk[3].length === 2) year = 2000 + year;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Stored ISO date → DD:MM:YY for the event date field. */
export function formatEventDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const [year, month, day] = iso.slice(0, 10).split("-");
  if (!year || !month || !day) return "";
  return `${day}:${month}:${year.slice(2)}`;
}

function lastSundayUtc(year: number, month: number): number {
  const lastDay = new Date(Date.UTC(year, month + 1, 0));
  return Date.UTC(year, month, lastDay.getUTCDate() - lastDay.getUTCDay());
}

/**
 * Event times are stored as UK wall-clock time (any zone suffix is ignored, the
 * apps never write one). Returns the real instant so a journey across a
 * clock change counts the hour that was actually worked.
 */
export function wallClockEpoch(stamp: string): number | null {
  const m = stamp.trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? "0"].map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  const summerStart = lastSundayUtc(y, 2) + 3_600_000;
  const summerEnd = lastSundayUtc(y, 9) + 2 * 3_600_000;
  return wall >= summerStart && wall < summerEnd ? wall - 3_600_000 : wall;
}

export function padClock(hours: number, minutes: number): string {
  return `${formatEventTime(hours, minutes)}:00`;
}

/**
 * Empty time means no timestamp (drafts may be partial).
 * Missing date uses fallbackDate (the invoice job date).
 */
export function combineEventDateTime(
  dateRaw: string,
  timeRaw: string,
  fallbackDate: string | null,
): { ok: true; iso: string | null } | { ok: false; reason: string } {
  const time = timeRaw.trim();
  const date = dateRaw.trim();
  if (!time) return { ok: true, iso: null };
  const clock = parseEventTime(time);
  if (!clock) return { ok: false, reason: "Use time as HH:MM." };
  const day = date ? parseEventDate(date) : fallbackDate && /^\d{4}-\d{2}-\d{2}/.test(fallbackDate) ? fallbackDate.slice(0, 10) : null;
  if (date && !parseEventDate(date)) return { ok: false, reason: "Use date as DD:MM:YY." };
  if (!day) return { ok: false, reason: "Add a date as DD:MM:YY." };
  return { ok: true, iso: `${day}T${padClock(clock.hours, clock.minutes)}` };
}

export function splitOccurredAt(
  iso: string | null | undefined,
  fallbackDate: string | null,
): { date: string; time: string } {
  if (!iso?.trim()) {
    return { date: formatEventDate(fallbackDate), time: "" };
  }
  const t = iso.trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}T/.test(t)) {
    const datePart = t.slice(0, 10);
    const timePart = t.slice(11, 16);
    const clock = parseEventTime(timePart);
    return {
      date: formatEventDate(datePart),
      time: clock ? formatEventTime(clock.hours, clock.minutes) : "",
    };
  }
  const clock = parseEventTime(t);
  if (clock) {
    return { date: formatEventDate(fallbackDate), time: formatEventTime(clock.hours, clock.minutes) };
  }
  return { date: formatEventDate(fallbackDate), time: "" };
}
