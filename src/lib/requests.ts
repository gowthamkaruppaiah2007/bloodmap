/**
 * Returns true if a blood request has status "expired" or its `needed_by`
 * date/time has already passed.
 */
export function isRequestExpired(neededBy?: string | null, status?: string | null): boolean {
  if (status === "expired") return true;
  if (!neededBy) return false;
  const dt = new Date(neededBy);
  if (Number.isNaN(dt.getTime())) return false;
  return dt.getTime() < Date.now();
}

/**
 * Formats the current local date & time for `<input type="datetime-local" min=... />`.
 */
export function getLocalDatetimeMin(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
