// Loaded on every gemini.google.com page (so reaching /usage from inside Gemini also works), but it
// only reads anything while the page is /usage. There it reads the usage numbers and sends them to
// the extension: whenever the page changes, and at least once a minute so the extension knows the
// tab is still open. Nothing else on any page is read or sent, and nothing at all once the user has
// removed Gemini in the settings.
(() => {
  const HEARTBEAT_MS = 60_000;
  // The page may not refresh its numbers by itself, so reload it on the same interval as the
  // Claude auto refresh in settings (default 5 minutes).
  let reloadMs = 5 * 60_000;
  let lastReload = Date.now();
  const GRACE_MS = 30_000; // give the page time to load before calling it unreadable
  const startedAt = Date.now();
  let removed = false;

  const onUsagePage = () => /\/usage\/?$/.test(location.pathname);
  // After the extension is reloaded or updated, this copy of the script loses its connection
  // (chrome.runtime.id disappears) and every extension call throws "Extension context invalidated".
  const connected = () => Boolean(globalThis.chrome?.runtime?.id);
  const timers = [];
  let observer = null;

  // Disconnected: stop everything. On the usage page, reload once so the current extension can put
  // in a fresh copy (if the extension was removed instead, nothing comes back, so this cannot loop).
  function stop() {
    observer?.disconnect();
    timers.forEach(clearInterval);
    if (onUsagePage()) location.reload();
  }

  function read() {
    if (!connected()) return stop();
    if (removed || !onUsagePage()) return;
    const parsed = globalThis.parseGeminiUsageText(document.body?.innerText ?? "", Date.now());
    if (!parsed && Date.now() - startedAt < GRACE_MS) return;
    try {
      chrome.runtime
        .sendMessage({ type: "gemini-usage", parsed, pageLoadedAt: Math.round(performance.timeOrigin), pageLang: document.documentElement.lang })
        .catch(() => {});
    } catch {
      // The extension was reloaded and this copy of the script is orphaned; the extension reloads
      // open usage tabs when it starts, which brings in a fresh copy.
    }
  }

  let pending = null;
  observer = new MutationObserver(() => {
    clearTimeout(pending);
    pending = setTimeout(read, 1000);
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });

  setTimeout(read, 2000);
  timers.push(setInterval(read, HEARTBEAT_MS));
  const useSettings = (settings) => {
    const minutes = settings?.refreshMinutes;
    if (Number.isInteger(minutes) && minutes >= 1) reloadMs = minutes * 60_000;
    const before = removed;
    removed = Array.isArray(settings?.removed) && settings.removed.includes("gemini");
    if (before && !removed) read(); // added back
  };
  chrome.storage.local.get("settings").then(({ settings }) => useSettings(settings), () => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) useSettings(changes.settings.newValue);
  });

  // Only reload while nobody is looking at the tab.
  timers.push(setInterval(() => {
    if (!removed && onUsagePage() && document.hidden && Date.now() - lastReload >= reloadMs) {
      lastReload = Date.now();
      location.reload();
    }
  }, 30_000));
})();
