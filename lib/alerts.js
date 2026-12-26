// Notifications: when a limit reaches 80% (where the badge turns red) and when it has reset.
// Off by default; the "notifications" permission is only asked for when they are turned on.
import { displayPct, formatRelativeReset, tierOf } from "./format.js";
import { GEMINI_STALE_MS } from "./gemini.js";
import { t } from "./i18n.js";
import { AUTO_ORDER, SERVICE_NAMES } from "./services.js";
import { saveSettings } from "./settings.js";
import { countText, countWhen, labelOf, shownWindows } from "./view.js";

const HOUR = 3_600_000;

// Only numbers that were just read: an alert about old ones could be wrong by now.
function isFresh(cache, settings, now) {
  if (!cache?.data || cache.lastError) return false;
  if (cache.tabOpen === false) return false; // Gemini and Muse
  return now - cache.data.fetchedAt <= settings.refreshMinutes * 60_000 + GEMINI_STALE_MS;
}

// `memory`: the limits already alerted about, { [windowId]: { resetsAt } }, with the reset time of
// that cycle. Returns the notices to show and the memory to keep.
export function planAlerts({ caches, settings, memory, now, lang }) {
  const notices = [];
  const next = { ...memory };
  for (const service of AUTO_ORDER) {
    if (!isFresh(caches[service], settings, now)) continue;
    for (const w of shownWindows(caches[service].data, settings)) {
      if (w.resetsAt != null && w.resetsAt <= now) continue; // the old cycle's numbers: wait for the new ones
      const vars = { service: SERVICE_NAMES[service], label: labelOf(w, lang) };
      const hot = tierOf(w.usedPct) === "hot";
      const noted = next[w.id];
      if (noted) {
        // Reset times can differ by seconds between readings; a new cycle's is hours later.
        const passed = noted.resetsAt != null && now >= noted.resetsAt;
        if (passed && (w.resetsAt == null || w.resetsAt > noted.resetsAt + HOUR)) {
          delete next[w.id];
          if (!hot && now - noted.resetsAt <= HOUR) {
            notices.push({ id: `reset:${w.id}`, title: t(lang, "alertReset", vars), message: t(lang, "alertResetBody") });
          }
        } else if (w.usedPct < 50) {
          delete next[w.id]; // another account, or a reset the user spent: start over, nothing to announce
        }
      }
      if (hot && !next[w.id]) {
        const id = `high:${w.id}`;
        if (w.total != null) {
          // A free Grok account: a number of questions.
          const title = t(lang, "svcPrefix", { service: `${vars.service} ${vars.label}`, text: countText(w, lang) });
          notices.push({ id, title, message: countWhen(w, now, lang) });
        } else {
          const message = w.resetsAt != null ? formatRelativeReset(w.resetsAt, now, lang) : t(lang, "notStarted");
          notices.push({ id, title: t(lang, "alertHigh", { ...vars, pct: displayPct(w.usedPct) }), message });
        }
        next[w.id] = { resetsAt: w.resetsAt };
      }
    }
  }
  return { notices, memory: next };
}

// Checks run one after another, so two at the same time can't announce the same thing twice.
export function createAlerter({ readState, writeMemory, hasPermission, notify, now }) {
  const check = async () => {
    const { settings, caches, memory, lang } = await readState();
    if (!settings.alerts || !(await hasPermission())) {
      if (Object.keys(memory).length) await writeMemory({});
      return;
    }
    const plan = planAlerts({ caches, settings, memory, now: now(), lang });
    await writeMemory(plan.memory);
    for (const notice of plan.notices) await notify(notice);
  };
  let last = Promise.resolve();
  return () => {
    last = last.catch(() => {}).then(check);
    return last;
  };
}

// The switch in settings and on the welcome page. Chrome's permission prompt can close the popup,
// which ends this function, so "on" is saved first; alerts only run once the permission is there.
export async function setAlerts(on, { storage, requestNotifications }) {
  await saveSettings({ alerts: on }, storage);
  if (!on) return;
  const granted = await requestNotifications().catch(() => false);
  if (!granted) await saveSettings({ alerts: false }, storage);
}
