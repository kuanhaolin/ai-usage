// Would a limit be used up before it resets, if usage goes on at its average pace so far?
// A rough guess: it knows nothing about nights or weekends.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// ChatGPT reports how long its windows are. Claude's weekly one was confirmed from a real reply;
// Gemini's 5 hours are assumed from how its page behaves, and Muse calls its limit weekly.
function windowLength(w) {
  if (w.windowSeconds != null) return w.windowSeconds * 1000;
  if (w.id === "five_hour" || w.id === "gemini_current") return 5 * HOUR;
  if (w.id.startsWith("seven_day") || w.id === "gemini_weekly" || w.id === "muse_weekly") return 7 * DAY;
  return null;
}

// `fetchedAt`: when `w` was read. Returns when it runs out and how long before the reset that is, or
// null when it would last, or when there is too little to go on (under 10% of the window or 5% used).
export function forecast(w, fetchedAt, now) {
  const length = windowLength(w);
  if (length == null || w.resetsAt == null || w.resetsAt <= now) return null;
  const elapsed = fetchedAt - (w.resetsAt - length);
  if (elapsed < length * 0.1 || w.usedPct < 5 || w.usedPct >= 100) return null;
  const emptyAt = fetchedAt + ((100 - w.usedPct) * elapsed) / w.usedPct;
  const earlyMs = w.resetsAt - emptyAt;
  return earlyMs >= MINUTE ? { emptyAt, earlyMs } : null;
}
