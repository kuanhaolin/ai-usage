// User settings: defaults, validation and persistence in chrome.storage.local ("settings").
import { LANGUAGES } from "./i18n.js";
import { BUILT_IN } from "./services.js";

const STORAGE_KEY = "settings";

export const DEFAULT_SETTINGS = Object.freeze({
  theme: "dark",
  show: Object.freeze({
    five_hour: true,
    seven_day: true,
    credits: true,
    resets: true,
    gemini_current: true,
    gemini_weekly: true,
    chatgpt_primary: true,
    chatgpt_secondary: true,
    chatgpt_credits: true,
    chatgpt_resets: true,
    muse_weekly: true, // Muse's and Grok's only matter once they were added
    muse_extra: true,
    grok_weekly: true,
    grok_credits: true,
    grok_fast: true, // of a free account
    grok_auto: true,
    grok_expert: true,
  }),
  removed: Object.freeze([]), // of Claude, Gemini and ChatGPT: not read and not shown until added (all, for a new user)
  badgeService: "auto", // which service the toolbar badge shows; "auto": the first one that can be read
  pctMode: "used", // numbers show what is "used" or what is "left"
  alerts: false, // notifications at 80% and on reset; also needs the "notifications" permission
  refreshMinutes: 5,
  size: "medium",
  lang: "auto",
  layout: "stacked", // "stacked": the services one below the other; "tabs": one service at a time
  activeService: "claude", // the tab last shown in "tabs" layout
});

export const REFRESH_CHOICES = [1, 5, 15, 30];

// Popup size: everything in the popup is scaled by this factor.
export const POPUP_SCALES = { small: 0.7, medium: 0.8, standard: 1 };

const THEMES = ["dark", "light"];
const LANGS = ["auto", ...LANGUAGES.map(([code]) => code)];
const PCT_MODES = ["used", "left"];
const LAYOUTS = ["stacked", "tabs"];
const SERVICES = ["claude", "gemini", "chatgpt", "muse", "grok"];
const BADGE_SERVICES = ["auto", "claude", "chatgpt", "gemini", "muse", "grok"];

const isValidMinutes = (n) => Number.isInteger(n) && n >= 1;

export function normalizeSettings(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const show = { ...DEFAULT_SETTINGS.show };
  if (r.show && typeof r.show === "object") {
    for (const [id, on] of Object.entries(r.show)) if (typeof on === "boolean") show[id] = on;
  }
  return {
    theme: THEMES.includes(r.theme) ? r.theme : DEFAULT_SETTINGS.theme,
    show,
    removed: BUILT_IN.filter((service) => Array.isArray(r.removed) && r.removed.includes(service)),
    badgeService: BADGE_SERVICES.includes(r.badgeService) ? r.badgeService : DEFAULT_SETTINGS.badgeService,
    pctMode: PCT_MODES.includes(r.pctMode) ? r.pctMode : DEFAULT_SETTINGS.pctMode,
    alerts: r.alerts === true,
    refreshMinutes: isValidMinutes(r.refreshMinutes) ? r.refreshMinutes : DEFAULT_SETTINGS.refreshMinutes,
    size: Object.hasOwn(POPUP_SCALES, r.size ?? "") ? r.size : DEFAULT_SETTINGS.size,
    lang: LANGS.includes(r.lang) ? r.lang : DEFAULT_SETTINGS.lang,
    layout: LAYOUTS.includes(r.layout) ? r.layout : DEFAULT_SETTINGS.layout,
    activeService: SERVICES.includes(r.activeService) ? r.activeService : DEFAULT_SETTINGS.activeService,
  };
}

export function parseRefreshInput(text) {
  const trimmed = String(text).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return isValidMinutes(n) ? n : null;
}

export function isShown(settings, id) {
  return settings.show[id] === true;
}

export async function loadSettings(storage = chrome.storage.local) {
  const stored = await storage.get(STORAGE_KEY);
  return normalizeSettings(stored[STORAGE_KEY]);
}

export async function saveSettings(partial, storage = chrome.storage.local) {
  const current = await loadSettings(storage);
  const next = normalizeSettings({ ...current, ...partial, show: { ...current.show, ...(partial.show ?? {}) } });
  await storage.set({ [STORAGE_KEY]: next });
  return next;
}

export async function setRemoved(service, gone, storage = chrome.storage.local) {
  const others = (await loadSettings(storage)).removed.filter((s) => s !== service);
  return saveSettings({ removed: gone ? [...others, service] : others }, storage);
}
