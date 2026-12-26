// UI text: one file per language in strings/, all with the same keys. Placeholders look like {name}.
import de from "./strings/de.js";
import en from "./strings/en.js";
import es from "./strings/es.js";
import fr from "./strings/fr.js";
import ja from "./strings/ja.js";
import ko from "./strings/ko.js";
import zhCN from "./strings/zh-CN.js";
import zhTW from "./strings/zh-TW.js";

export const STRINGS = { en, "zh-TW": zhTW, "zh-CN": zhCN, ja, ko, fr, de, es };

// [code, its own name], in the order the language menus list them.
export const LANGUAGES = [
  ["en", "English"],
  ["zh-TW", "繁體中文"],
  ["zh-CN", "简体中文"],
  ["ja", "日本語"],
  ["ko", "한국어"],
  ["fr", "Français"],
  ["de", "Deutsch"],
  ["es", "Español"],
];

// "auto" follows the browser: Chinese is Simplified for zh-CN, zh-SG and zh-Hans, otherwise
// Traditional; a language without its own texts gets English.
export function resolveLang(setting, browserLanguage) {
  if (Object.hasOwn(STRINGS, setting)) return setting;
  const [language, ...rest] = String(browserLanguage ?? "").toLowerCase().split(/[-_]/);
  if (language !== "zh") return Object.hasOwn(STRINGS, language) ? language : "en";
  if (rest.includes("hant")) return "zh-TW";
  return rest.some((part) => ["hans", "cn", "sg"].includes(part)) ? "zh-CN" : "zh-TW";
}

export function t(lang, key, vars = {}) {
  const text = STRINGS[lang]?.[key] ?? en[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? `{${name}}`));
}

const MODELS = ["opus", "sonnet", "haiku", "fable"];

export function windowLabel(id, lang) {
  if (id === "five_hour") return t(lang, "winFiveHour");
  if (id === "seven_day") return t(lang, "winSevenDay");
  // Gemini's 「目前用量」 resets every 5 hours: the same kind of limit as Claude's, so the same names.
  if (id === "gemini_current") return t(lang, "winFiveHour");
  if (id === "gemini_weekly" || id === "muse_weekly" || id === "grok_weekly") return t(lang, "winSevenDay");
  const model = id.startsWith("seven_day_") ? id.slice("seven_day_".length) : "";
  if (!MODELS.includes(model)) return null;
  return t(lang, "winModel", { model: model[0].toUpperCase() + model.slice(1) });
}

const HOUR_SECONDS = 3600;
const DAY_SECONDS = 86_400;

// Names a limit by how long it lasts (ChatGPT reports the length in seconds): 5 hours and 7 days get
// the same names as Claude's limits; anything else is "N 天" / "N 小時". Null if it is not whole hours.
export function periodLabel(seconds, lang) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds === 5 * HOUR_SECONDS) return t(lang, "winFiveHour");
  if (seconds === 7 * DAY_SECONDS) return t(lang, "winSevenDay");
  if (seconds % DAY_SECONDS === 0) return t(lang, "winDays", { n: seconds / DAY_SECONDS });
  if (seconds % HOUR_SECONDS === 0) return t(lang, "winHours", { n: seconds / HOUR_SECONDS });
  return null;
}
