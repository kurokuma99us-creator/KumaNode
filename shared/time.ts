/**
 * @file Local-offset ISO-8601 timestamp helpers shared by server logs, database records and UI.
 */

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function pad3(n: number): string {
  return String(n).padStart(3, '0');
}

/** Formats a Date as ISO-8601 with local timezone offset (e.g. `2026-12-01T10:05:12.123-06:00`). */
export function formatLocalIsoOffset(date: Date, options?: { includeMs?: boolean }): string {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hour = pad2(date.getHours());
  const minute = pad2(date.getMinutes());
  const second = pad2(date.getSeconds());
  const ms = options?.includeMs ? `.${pad3(date.getMilliseconds())}` : '';
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const tzH = pad2(Math.floor(abs / 60));
  const tzM = pad2(abs % 60);
  return `${year}-${month}-${day}T${hour}:${minute}:${second}${ms}${sign}${tzH}:${tzM}`;
}

/** Returns the current UTC ISO-8601 timestamp string. */
export function nowIso(): string {
  return new Date().toISOString();
}
