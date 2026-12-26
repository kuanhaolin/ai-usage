// Gemini: there is no usage API, so a content script reads gemini.google.com/usage while that
// tab is open (the same way other extensions do it) and sends what it read here.

// A reading counts as stale once it is older than the auto refresh interval plus this much slack
// (the usage tab reports every minute and reloads itself on the same interval as Claude).
export const GEMINI_STALE_MS = 60_000;

const WINDOWS = [
  ["current", "gemini_current", "5 小時"], // the page calls it 目前用量; it resets every 5 hours
  ["weekly", "gemini_weekly", "每週"],
];

// `parsed` is what parseGeminiUsageText returned for the page; `pageLoadedAt` is when that page
// was loaded. The reading is dated by the page's own 「N 分鐘前更新」 label when it gives a real age;
// otherwise by the page load, since the page may never update a 「剛才更新」 label.
export function geminiDataFromParsed(parsed, now, pageLoadedAt) {
  const ago = parsed.updatedAgoMs;
  const fromLabel = ago != null && ago > 0 ? now - ago : null;
  const loaded = pageLoadedAt ?? now;
  const fetchedAt = fromLabel != null ? Math.min(fromLabel, loaded) : loaded;
  return {
    service: "gemini",
    plan: parsed.plan ?? null,
    windows: WINDOWS.filter(([key]) => parsed[key]).map(([key, id, label]) => ({
      id,
      label,
      usedPct: parsed[key].usedPct,
      resetsAt: parsed[key].resetsAt,
    })),
    fetchedAt,
  };
}

// Why the open usage page gave no numbers. gemini-parse.js only knows English and Traditional
// Chinese; `pageLang` is the page's <html lang> ("en-US", "zh-TW", "ja"…, "" if it has none).
export function geminiErrorKind(pageLang) {
  const lang = String(pageLang ?? "").toLowerCase().replaceAll("_", "-");
  return lang === "" || /^(en|zh-(tw|hk|mo|hant))(-|$)/.test(lang) ? "parse_failed" : "unsupported_lang";
}
