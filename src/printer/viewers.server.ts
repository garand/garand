// Who has the page open, by a random number each tab makes up. Nothing about
// the person is kept, and it's all forgotten a moment after they leave.
const viewers = new Map<string, number>();
const MAX_VIEWERS = 200_000;
/** The most check-ins to take per second. Tabs wait longer when it's busy. */
const MAX_RATE = 300;

export function isViewerId(id: unknown): id is string {
  return typeof id === "string" && /^[0-9a-f-]{36}$/.test(id);
}

/** Counts this tab as watching, and says when it should check in again. */
export function checkIn(id: string) {
  const now = Date.now();
  const seconds = Math.max(15, Math.ceil(viewers.size / MAX_RATE));
  // Put back at the end, so the map stays roughly in order of who leaves first.
  viewers.delete(id);
  if (viewers.size < MAX_VIEWERS) viewers.set(id, now + seconds * 2500);
  for (const [viewer, leavesAt] of viewers) {
    if (leavesAt > now) break;
    viewers.delete(viewer);
  }
  return { viewers: Math.max(1, viewers.size), seconds };
}

export function checkOut(id: string) {
  viewers.delete(id);
}
