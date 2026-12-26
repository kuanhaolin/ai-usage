import { fetchClaudeQuota } from "./providers/claude.js";
import { fetchChatGPTQuota } from "./providers/chatgpt.js";
import { GROK_URL, fetchGrokQuota, requestGrok, requestGrokLimits } from "./providers/grok.js";
import { createRefresher, planAlarms } from "./lib/refresh.js";
import { buildToolbarBadge } from "./lib/view.js";
import { loadSettings, normalizeSettings, saveSettings } from "./lib/settings.js";
import { resolveLang } from "./lib/i18n.js";
import { createAlerter } from "./lib/alerts.js";
import { openTab } from "./lib/open-tab.js";
import { runInTab } from "./lib/in-tab.js";
import { BUILT_IN, OPTIONAL_SITES, serviceOfWindow } from "./lib/services.js";
import { geminiDataFromParsed, geminiErrorKind } from "./lib/gemini.js";
import { MUSE_URL, createMuseReader, readMusePage } from "./providers/muse.js";

const EMPTY_CACHE = { data: null, lastAttemptAt: null, lastError: null };

const getLastActiveOrg = () =>
  chrome.cookies.get({ url: "https://claude.ai", name: "lastActiveOrg" }).then((c) => c?.value ?? null);

const readCache = async () => (await chrome.storage.local.get("cache")).cache ?? EMPTY_CACHE;
// A service may have been removed while it was being asked: then nothing is stored.
const storeIfAdded = async (service, values) => {
  if (await isAdded(service)) await chrome.storage.local.set(values);
};
const writeCache = (cache) => storeIfAdded("claude", { cache });

const refreshData = createRefresher({
  fetchQuota: () => fetchClaudeQuota({ getCookie: getLastActiveOrg }),
  readCache,
  writeCache,
  now: () => Date.now(),
});

// ChatGPT (Codex) usage: same cache shape, its own storage key, refreshed together with Claude.
const readChatGPT = async () => (await chrome.storage.local.get("chatgpt")).chatgpt ?? EMPTY_CACHE;
const writeChatGPT = (chatgpt) => storeIfAdded("chatgpt", { chatgpt });

const refreshChatGPT = createRefresher({
  fetchQuota: () => fetchChatGPTQuota(),
  readCache: readChatGPT,
  writeCache: writeChatGPT,
  now: () => Date.now(),
});

async function readCaches() {
  const [stored, museAdded, grokAdded] = await Promise.all([
    chrome.storage.local.get(["cache", "chatgpt", "gemini", "muse", "grok"]),
    isAdded("muse"),
    isAdded("grok"),
  ]);
  return {
    claude: stored.cache ?? EMPTY_CACHE,
    chatgpt: stored.chatgpt ?? EMPTY_CACHE,
    gemini: stored.gemini ?? null,
    muse: museAdded ? (stored.muse ?? { data: null, lastError: null }) : null,
    grok: grokAdded ? (stored.grok ?? EMPTY_CACHE) : null,
  };
}

async function applyBadge(settings) {
  const badge = buildToolbarBadge(await readCaches(), settings, Date.now(), resolveLang(settings.lang, navigator.language));
  await Promise.all([
    chrome.action.setBadgeText({ text: badge.text }),
    chrome.action.setBadgeBackgroundColor({ color: badge.color }),
    chrome.action.setBadgeTextColor({ color: "#FFFFFF" }),
    chrome.action.setTitle({ title: badge.title }),
  ]);
}

const checkAlerts = createAlerter({
  readState: async () => {
    const [settings, caches, { alerts }] = await Promise.all([loadSettings(), readCaches(), chrome.storage.local.get("alerts")]);
    return { settings, caches, memory: alerts ?? {}, lang: resolveLang(settings.lang, navigator.language) };
  },
  writeMemory: (alerts) => chrome.storage.local.set({ alerts }),
  hasPermission: () => chrome.permissions.contains({ permissions: ["notifications"] }),
  notify: ({ id, title, message }) =>
    chrome.notifications.create(id, { type: "basic", iconUrl: chrome.runtime.getURL("icons/icon-128.png"), title, message }),
  now: () => Date.now(),
});

// `checkGeminiTab`: also look for an open Gemini usage tab. Done on automatic refreshes and when
// the user presses ⟳, not when the popup merely opens. `manual`: the user pressed ⟳.
async function refresh({ checkGeminiTab = false, manual = false } = {}) {
  // On its own, so a slow muse.ai doesn't hold up the others; what it stores redraws the badge.
  const muse = readMuse({ manual }).catch((err) => console.error("[AI Usage]", err));
  // Each refresher records its own failure in its cache, so one service failing does not stop the other.
  const [cache, chatgpt, grok] = await Promise.all([
    refreshIfAdded("claude", refreshData),
    refreshIfAdded("chatgpt", refreshChatGPT),
    refreshIfAdded("grok", refreshGrok),
  ]);
  if (checkGeminiTab) await recordGeminiTab();
  const settings = await loadSettings();
  const { afterReset } = planAlarms(settings, [cache, chatgpt, grok], Date.now());
  if (afterReset) await chrome.alarms.create(afterReset.name, { when: afterReset.when });
  else await chrome.alarms.clear("after-reset");
  await applyBadge(settings);
  await checkAlerts();
  await muse;
}

const refreshIfAdded = async (service, refreshService) => ((await isAdded(service)) ? refreshService() : null);

async function schedulePeriodic(settings) {
  const { periodic } = planAlarms(settings, EMPTY_CACHE, Date.now());
  await chrome.alarms.create(periodic.name, { periodInMinutes: periodic.periodInMinutes });
}

async function start() {
  await schedulePeriodic(await loadSettings());
  await refresh({ checkGeminiTab: true });
}

const quietly = (promise) => promise.catch((err) => console.error("[AI Usage]", err));

// After an install, update or reload, open Gemini usage tabs still run the old copy of the content
// script, which can no longer reach the extension; reload them so they get the current one.
async function reloadGeminiTabs() {
  const tabs = await chrome.tabs.query({ url: GEMINI_USAGE_URLS });
  await Promise.all(tabs.map((tab) => chrome.tabs.reload(tab.id)));
}

// Only the first time, not after an update or a reload: nothing is read until the user has picked the
// services on the welcome page. They also start with tabs; for everyone else the default stays "stacked".
async function welcome() {
  await saveSettings({ removed: BUILT_IN, layout: "tabs" });
  await openTab({ url: chrome.runtime.getURL("welcome/welcome.html") });
  await start();
}

chrome.runtime.onInstalled.addListener(({ reason }) => {
  quietly(reason === "install" ? welcome() : start());
  quietly(reloadGeminiTabs());
  for (const service of Object.keys(OPTIONAL_SITES)) quietly(watchPages(service)); // an update clears registered scripts
});
chrome.runtime.onStartup.addListener(() => quietly(start()));

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "refresh" || alarm.name === "after-reset") quietly(refresh({ checkGeminiTab: true }));
});

// Settings changes and new Gemini, Muse and Grok readings (written when the usage page reports, including
// right after it opens) redraw the badge and check the alerts right away. A closed usage tab is noticed at
// the next automatic refresh or ⟳ (recordGeminiTab), as the popup does.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !(changes.settings || changes.gemini || changes.muse || changes.grok)) return;
  quietly(
    (async () => {
      if (changes.settings) await followRemovals(changes.settings);
      const settings = await loadSettings();
      if (changes.settings && changes.settings.oldValue?.refreshMinutes !== settings.refreshMinutes) await schedulePeriodic(settings);
      await applyBadge(settings);
      await checkAlerts();
    })(),
  );
});

// ---- Gemini: readings come from the content script on an open gemini.google.com/usage tab ----
const GEMINI_USAGE_URLS = ["https://gemini.google.com/usage*", "https://gemini.google.com/u/*/usage*"];

// A reading proves the usage tab is open.
async function storeGeminiReading({ parsed, pageLoadedAt, pageLang }) {
  if (!(await isAdded("gemini"))) return;
  if (parsed) {
    const now = Date.now();
    // Only trust a page load time that is a real, recent past time.
    const loaded = Number.isFinite(pageLoadedAt) && pageLoadedAt <= now && pageLoadedAt > now - 86_400_000 ? pageLoadedAt : undefined;
    await chrome.storage.local.set({ gemini: { data: geminiDataFromParsed(parsed, now, loaded), lastError: null, tabOpen: true } });
    return;
  }
  const { gemini } = await chrome.storage.local.get("gemini");
  await chrome.storage.local.set({
    gemini: { data: gemini?.data ?? null, lastError: { kind: geminiErrorKind(pageLang), message: "" }, tabOpen: true },
  });
}

// Record whether a Gemini usage tab is open; the popup shows 「已關閉」 when it is not.
async function recordGeminiTab() {
  if (!(await isAdded("gemini"))) return;
  const tabs = await chrome.tabs.query({ url: GEMINI_USAGE_URLS });
  const tabOpen = tabs.length > 0;
  const { gemini } = await chrome.storage.local.get("gemini");
  if (gemini?.tabOpen === tabOpen) return;
  await chrome.storage.local.set({ gemini: { data: gemini?.data ?? null, lastError: gemini?.lastError ?? null, tabOpen } });
}

// Bring an open usage tab forward, or open one pinned so it can stay open in the background.
async function openGeminiTab() {
  const [tab] = await chrome.tabs.query({ url: GEMINI_USAGE_URLS });
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return;
  }
  await openTab({ url: "https://gemini.google.com/usage", pinned: true, active: true });
}

// ---- Adding and removing services (lib/services.js) ----
// Muse and Grok: Chrome's permission says whether they are there. The others: the settings do.
async function isAdded(service) {
  if (OPTIONAL_SITES[service]) return chrome.permissions.contains({ origins: [OPTIONAL_SITES[service]] });
  return !(await loadSettings()).removed.includes(service);
}

// After a change of the settings: forget what was just removed, read what was just added back.
async function followRemovals({ oldValue, newValue }) {
  const before = normalizeSettings(oldValue).removed;
  const after = normalizeSettings(newValue).removed;
  for (const service of BUILT_IN) if (after.includes(service) && !before.includes(service)) await forget(service);
  if (before.some((service) => !after.includes(service))) quietly(refresh({ checkGeminiTab: true }));
}

const askTab = (tabId, func, args, ms) =>
  runInTab({ executeScript: (options) => chrome.scripting.executeScript(options), tabId, func, args, ms });

const servicesOf = (origins) => Object.keys(OPTIONAL_SITES).filter((service) => origins?.includes(OPTIONAL_SITES[service]));

const STORED_AS = { claude: ["cache"], muse: ["muse", "museAction"] }; // the others: under their own name

async function forget(service) {
  await chrome.storage.local.remove(STORED_AS[service] ?? [service]);
  if ((await loadSettings()).badgeService === service) await saveSettings({ badgeService: "auto" });
  await applyBadge(await loadSettings());
}

chrome.permissions.onAdded.addListener(({ origins }) => {
  const added = servicesOf(origins);
  for (const service of added) quietly(watchPages(service));
  if (added.includes("muse")) quietly(readMuse());
  if (added.includes("grok")) quietly(refresh());
});
chrome.permissions.onRemoved.addListener(({ origins }) => servicesOf(origins).forEach((service) => quietly(forget(service))));

// ---- Grok: asked in the background like Claude; through an open grok.com tab if that is refused, and
// for what a free account has left ----
async function askGrokTab(func) {
  const tabs = await chrome.tabs.query({ url: OPTIONAL_SITES.grok });
  const tab = tabs.find((t) => !t.discarded && !t.frozen);
  return tab ? askTab(tab.id, func, [], 20_000) : null; // it gives up by itself after 15 s
}

const refreshGrok = createRefresher({
  fetchQuota: () => fetchGrokQuota({ requestInTab: () => askGrokTab(requestGrok), limitsInTab: () => askGrokTab(requestGrokLimits) }),
  readCache: async () => (await chrome.storage.local.get("grok")).grok ?? EMPTY_CACHE,
  writeCache: (grok) => storeIfAdded("grok", { grok }),
  now: () => Date.now(),
});

// An open page only helps a free account, or when Grok could not be read.
async function grokPageOpened() {
  const { grok } = await chrome.storage.local.get("grok");
  if (!grok?.data || grok.lastError || grok.data.plan === "Free") await refreshIfAdded("grok", refreshGrok);
}

// ---- Muse: read inside an open muse.ai tab (providers/muse.js) ----
const readMuse = createMuseReader({
  isAdded: () => isAdded("muse"),
  findTabs: () => chrome.tabs.query({ url: OPTIONAL_SITES.muse }),
  runInTab: (tabId, known) => askTab(tabId, readMusePage, [known], 30_000), // it gives up by itself after 25 s
  load: () => chrome.storage.local.get(["muse", "museAction"]),
  save: (changes) => chrome.storage.local.set(changes),
  now: () => Date.now(),
});

// ---- Muse and Grok pages ----
const PAGES = {
  muse: { url: MUSE_URL, opened: () => readMuse() },
  grok: { url: GROK_URL, opened: grokPageOpened },
};

// Have the service's pages report when they load, so opening one (or signing in) shows the numbers at once.
async function watchPages(service) {
  const id = `${service}-open`;
  if (!(await isAdded(service))) return;
  if ((await chrome.scripting.getRegisteredContentScripts({ ids: [id] })).length) return;
  await chrome.scripting.registerContentScripts([{ id, matches: [OPTIONAL_SITES[service]], js: ["content/page-open.js"] }]);
}

// Bring an open tab of the service forward, or open one pinned so it can stay open in the background.
async function openPageTab(service) {
  const { url, opened } = PAGES[service];
  const [tab] = await chrome.tabs.query({ url: OPTIONAL_SITES[service] });
  if (!tab) return openTab({ url, pinned: true, active: true });
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  await opened();
}

// ---- Alerts ----
const USAGE_PAGES = { claude: "https://claude.ai/settings/usage", chatgpt: "https://chatgpt.com/codex/settings/usage", grok: "https://grok.com/?_s=usage" };

// Clicking a notification ("high:five_hour", "reset:gemini_weekly") opens that service's usage page.
async function openUsagePage(notificationId) {
  await chrome.notifications.clear(notificationId);
  const service = serviceOfWindow(notificationId.split(":")[1] ?? "");
  if (service === "gemini") await openGeminiTab();
  else if (service === "muse") await openPageTab("muse");
  else await openTab({ url: USAGE_PAGES[service] });
}

// chrome.notifications only exists once the user has allowed it, possibly while this is running.
function listenForNotificationClicks() {
  const onClicked = chrome.notifications?.onClicked;
  if (onClicked && !onClicked.hasListener(onNotificationClick)) onClicked.addListener(onNotificationClick);
}
const onNotificationClick = (id) => quietly(openUsagePage(id));
listenForNotificationClicks();
chrome.permissions.onAdded.addListener(({ permissions }) => {
  if (!permissions?.includes("notifications")) return;
  listenForNotificationClicks();
  quietly(checkAlerts());
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "gemini-usage") {
    if (sender.url?.startsWith("https://gemini.google.com/")) quietly(storeGeminiReading(msg));
    return false;
  }
  if (msg?.type === "page-open") {
    const page = Object.values(PAGES).find(({ url }) => sender.url?.startsWith(url));
    if (page) quietly(page.opened());
    return false;
  }
  const open = { "open-gemini": openGeminiTab, "open-muse": () => openPageTab("muse"), "open-grok": () => openPageTab("grok") }[msg?.type];
  if (open) {
    open().then(
      () => sendResponse({ ok: true }),
      (err) => sendResponse({ ok: false, error: String(err) }),
    );
    return true;
  }
  if (msg?.type === "refresh") {
    refresh({ checkGeminiTab: msg.manual === true, manual: msg.manual === true }).then(
      () => sendResponse({ ok: true }),
      (err) => sendResponse({ ok: false, error: String(err) }),
    );
    return true;
  }
  return false;
});
