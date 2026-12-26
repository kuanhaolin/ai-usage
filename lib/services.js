// What the services have in common: names, which limits belong to which service, and
// whether a service has numbers to show right now.

export const SERVICE_NAMES = { claude: "Claude", chatgpt: "ChatGPT", gemini: "Gemini", muse: "Muse", grok: "Grok" };

// Services that are only there once the user adds them, which asks for the permission to use their site.
export const OPTIONAL_SITES = { muse: "https://muse.ai/*", grok: "https://grok.com/*" };

// The others have the permission from the start and Chrome can't take it back, so settings.removed says
// which of them the user doesn't want: all of them after installing, until some are picked.
export const BUILT_IN = Object.keys(SERVICE_NAMES).filter((service) => !OPTIONAL_SITES[service]);

// `cache`: what is stored for the service; null for Muse and Grok before they were added.
export const isThere = (service, settings, cache) => (OPTIONAL_SITES[service] ? cache != null : !settings.removed.includes(service));

// The order the automatic toolbar badge tries them in.
export const AUTO_ORDER = ["claude", "chatgpt", "gemini", "muse", "grok"];

export function serviceOfWindow(id) {
  if (id.startsWith("chatgpt_")) return "chatgpt";
  if (id.startsWith("gemini_")) return "gemini";
  if (id.startsWith("muse_")) return "muse";
  if (id.startsWith("grok_")) return "grok";
  return "claude";
}

const CHATGPT_WINDOW_IDS = ["chatgpt_primary", "chatgpt_secondary"];

// Additional Muse tokens: only there for an account that has, or had, some.
export const hasMuseExtra = (data) => data?.extra != null && (data.extra.balance > 0 || data.extra.total > 0);

// What Grok shows: the weekly limit and credits of a paid plan, or the questions per mode of a free one.
export const grokItems = (data) => (data?.plan === "Free" ? ["grok_fast", "grok_auto", "grok_expert"] : ["grok_weekly", "grok_credits"]);

// Is any of the service's items ticked in settings, and the service not removed? For ChatGPT, Muse and
// Grok only what the account has counts (the settings page lists nothing else), or everything before
// anything was read.
export function isServiceOn(service, settings, data) {
  if (settings.removed.includes(service)) return false;
  if (service === "chatgpt") {
    const windowIds = data?.windows?.length ? data.windows.map((w) => w.id) : CHATGPT_WINDOW_IDS;
    return [...windowIds, "chatgpt_credits", "chatgpt_resets"].some((id) => settings.show[id] === true);
  }
  if (service === "grok" && data) return grokItems(data).some((id) => settings.show[id] === true);
  if (service === "muse" && data && !hasMuseExtra(data)) return settings.show.muse_weekly === true;
  return Object.entries(settings.show).some(([id, on]) => on === true && serviceOfWindow(id) === service);
}

// The limit the badge shows: 5 hours where there is one. Without it, Claude and Gemini fall back to
// the weekly limit (Claude Ultra is said to have only that) and ChatGPT to its first one. Muse and
// a paid Grok plan only have a weekly limit; a free Grok account has questions per mode.
const BADGE_WINDOWS = {
  claude: ["five_hour", "seven_day"],
  chatgpt: ["chatgpt_primary"],
  gemini: ["gemini_current", "gemini_weekly"],
  muse: ["muse_weekly"],
  grok: ["grok_weekly", "grok_fast", "grok_auto", "grok_expert"],
};

export function badgeWindow(service, data) {
  const windows = data?.windows ?? [];
  for (const id of BADGE_WINDOWS[service]) {
    const found = windows.find((w) => w.id === id);
    if (found) return found;
  }
  return service === "chatgpt" ? (windows[0] ?? null) : null;
}

// Old numbers after a failed refresh still count, so the badge does not jump between services;
// a signed-out account or a closed Gemini or Muse tab does not (a free Grok account then has no windows).
export function isReadable(service, cache) {
  if (!badgeWindow(service, cache?.data)) return false;
  if (cache.lastError?.kind === "not_logged_in") return false;
  return cache.tabOpen !== false;
}
