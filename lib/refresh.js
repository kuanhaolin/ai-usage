// One refresh cycle (fetch → cache) and the alarm schedule derived from it.
import { QuotaError } from "./errors.js";

const AFTER_RESET_DELAY = 60_000;

// Errors that say the account itself changed (no subscription, several to choose from, a reply for
// another account): the old numbers belong to another account, so they are dropped, not shown as stale.
export const ACCOUNT_ERRORS = ["no_org", "org_ambiguous", "account_mismatch"];

export async function runRefresh({ fetchQuota, readCache, writeCache, now }) {
  let next;
  try {
    const data = await fetchQuota();
    next = { data, lastAttemptAt: now(), lastError: null };
  } catch (err) {
    const previous = await readCache();
    const lastError =
      err instanceof QuotaError
        ? { kind: err.kind, message: err.message }
        : { kind: "unexpected_shape", message: String(err) };
    const keep = !ACCOUNT_ERRORS.includes(lastError.kind);
    next = { data: keep ? (previous?.data ?? null) : null, lastAttemptAt: now(), lastError };
  }
  await writeCache(next);
  return next;
}

export function createRefresher(deps) {
  let inFlight = null;
  return () => {
    if (!inFlight) {
      inFlight = runRefresh(deps).finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  };
}

// `caches`: one cache or a list of them (Claude and ChatGPT); the after-reset alarm follows the
// earliest future reset among all of them.
export function planAlarms(settings, caches, now) {
  const upcoming = [caches]
    .flat()
    .flatMap((cache) => cache?.data?.windows ?? [])
    .map((w) => w.resetsAt)
    .filter((t) => t != null && t > now);
  return {
    periodic: { name: "refresh", periodInMinutes: settings.refreshMinutes },
    afterReset: upcoming.length ? { name: "after-reset", when: Math.min(...upcoming) + AFTER_RESET_DELAY } : null,
  };
}
