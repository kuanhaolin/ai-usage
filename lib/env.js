// Storage, clock and messaging for the popup and the welcome page: real Chrome, or sample data
// when the page is opened outside the extension (popup/dev-mock.js, a development file not included here).

import { MUSE_URL } from "../providers/muse.js";
import { GROK_URL } from "../providers/grok.js";
import { OPTIONAL_SITES } from "./services.js";
import { setRemoved } from "./settings.js";

const EMPTY_CACHE = { data: null, lastAttemptAt: null, lastError: null };
const EMPTY_GEMINI = { data: null, lastError: null }; // Muse starts the same

export async function createEnv() {
  if (globalThis.chrome?.storage?.local) {
    const local = chrome.storage.local;
    const site = (service) => ({ origins: [OPTIONAL_SITES[service]] });
    // Null until the service was added, which is when the extension may use its site.
    const loadAdded = async (service, empty) =>
      (await chrome.permissions.contains(site(service))) ? ((await local.get(service))[service] ?? empty) : null;
    return {
      storage: local,
      now: () => Date.now(),
      timeZone: undefined,
      browserLanguage: navigator.language,
      openSettings: false,
      loadCache: async () => (await local.get("cache")).cache ?? EMPTY_CACHE,
      loadGemini: async () => (await local.get("gemini")).gemini ?? EMPTY_GEMINI,
      loadChatGPT: async () => (await local.get("chatgpt")).chatgpt ?? EMPTY_CACHE,
      loadMuse: () => loadAdded("muse", EMPTY_GEMINI),
      loadGrok: () => loadAdded("grok", EMPTY_CACHE),
      // The background notices either way: it reads the service, or forgets its numbers.
      addService: (service) => (OPTIONAL_SITES[service] ? chrome.permissions.request(site(service)) : setRemoved(service, false, local)),
      removeService: (service) => (OPTIONAL_SITES[service] ? chrome.permissions.remove(site(service)) : setRemoved(service, true, local)),
      // manual: the user pressed ⟳, so the background also looks for the Gemini usage tab.
      refresh: (manual) => chrome.runtime.sendMessage({ type: "refresh", manual }),
      openGemini: () => chrome.runtime.sendMessage({ type: "open-gemini" }),
      openMuse: () => chrome.runtime.sendMessage({ type: "open-muse" }),
      openGrok: () => chrome.runtime.sendMessage({ type: "open-grok" }),
      // Whether the icon is pinned to the toolbar; null if this Chrome can't tell.
      isPinned: async () => (await chrome.action.getUserSettings?.())?.isOnToolbar ?? null,
      hasNotifications: () => chrome.permissions.contains({ permissions: ["notifications"] }),
      requestNotifications: () => chrome.permissions.request({ permissions: ["notifications"] }),
      onChange: (fn) => {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area === "local" && ["cache", "settings", "gemini", "chatgpt", "muse", "grok"].some((key) => changes[key])) fn();
        });
        chrome.permissions.onAdded.addListener(() => fn());
        chrome.permissions.onRemoved.addListener(() => fn());
      },
    };
  }
  const mock = await import("../popup/dev-mock.js");
  const scenario = mock.mockScenario(new URLSearchParams(location.search).get("mock"));
  const storage = mock.makeMockStorage({
    settings: scenario.settings,
    cache: scenario.cache,
    gemini: scenario.gemini,
    chatgpt: scenario.chatgpt,
    muse: scenario.muse,
    grok: scenario.grok,
  });
  const listeners = [];
  const originalSet = storage.set.bind(storage);
  storage.set = async (obj) => {
    await originalSet(obj);
    listeners.forEach((fn) => fn());
  };
  return {
    storage,
    now: () => mock.MOCK_NOW,
    timeZone: mock.MOCK_TZ,
    browserLanguage: new URLSearchParams(location.search).get("lang") ?? "zh-TW",
    openSettings: scenario.openSettings,
    loadCache: async () => (await storage.get("cache")).cache ?? EMPTY_CACHE,
    loadGemini: async () => (await storage.get("gemini")).gemini ?? EMPTY_GEMINI,
    loadChatGPT: async () => (await storage.get("chatgpt")).chatgpt ?? EMPTY_CACHE,
    loadMuse: async () => (await storage.get("muse")).muse ?? null,
    loadGrok: async () => (await storage.get("grok")).grok ?? null,
    addService: (service) =>
      OPTIONAL_SITES[service]
        ? storage.set({ [service]: service === "muse" ? { ...EMPTY_GEMINI, tabOpen: false } : EMPTY_CACHE })
        : setRemoved(service, false, storage),
    removeService: (service) => (OPTIONAL_SITES[service] ? storage.set({ [service]: null }) : setRemoved(service, true, storage)),
    refresh: async () => ({ ok: true }),
    openGemini: async () => window.open("https://gemini.google.com/usage", "_blank"),
    openMuse: async () => window.open(MUSE_URL, "_blank"),
    openGrok: async () => window.open(GROK_URL, "_blank"),
    isPinned: async () => scenario.pinned,
    hasNotifications: async () => true,
    requestNotifications: async () => true,
    onChange: (fn) => listeners.push(fn),
  };
}
