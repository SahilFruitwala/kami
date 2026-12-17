/** Install-nudge dismissal is remembered this long on a device. */
export const INSTALL_DISMISS_MS = 14 * 24 * 60 * 60 * 1000;

/** True while `storedAt` (ms epoch as stored string) is within the window. */
export function isDismissed(now: number, storedAt: string | number | null | undefined): boolean {
  if (storedAt === null || storedAt === undefined || storedAt === "") return false;
  const at = Number(storedAt);
  if (!Number.isFinite(at)) return false;
  // A timestamp in the future (clock change) is treated as expired.
  if (at > now) return false;
  return now - at < INSTALL_DISMISS_MS;
}
