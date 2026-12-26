// Pure formatting helpers. All times are epoch milliseconds. `lang` is a code from
// LANGUAGES in i18n.js, "zh-TW" by default.
import { t } from "./i18n.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function tierOf(pct) {
  const p = Math.round(pct);
  if (p >= 80) return "hot";
  if (p >= 50) return "mid";
  return "ok";
}

export function displayPct(pct) {
  return Math.min(100, Math.max(0, Math.round(pct)));
}

// The number to show for a limit that is `pct` used: that, or what is left of it.
export function shownPct(pct, mode = "used") {
  return mode === "left" ? 100 - displayPct(pct) : displayPct(pct);
}

export function segmentsFor(pct) {
  if (pct <= 0) return 0;
  return Math.max(1, Math.min(10, Math.floor(pct / 10)));
}

export function formatRelativeReset(resetsAt, now, lang = "zh-TW") {
  const diff = resetsAt - now;
  const d = Math.floor(diff / DAY);
  const h = Math.floor((diff % DAY) / HOUR);
  const m = Math.floor((diff % HOUR) / MINUTE);
  if (d >= 1) return h ? t(lang, "relDH", { d, h }) : t(lang, "relD", { d });
  if (h >= 1) return m ? t(lang, "relHM", { h, m }) : t(lang, "relH", { h });
  if (m >= 1) return t(lang, "relM", { m });
  return t(lang, "relSoon");
}

// A length of time: "2 天 10 小時", "1 小時 20 分", "40 分" (at least one minute).
// `rough`: leave the minutes out once there are hours.
export function formatSpan(ms, lang = "zh-TW", { rough = false } = {}) {
  const d = Math.floor(ms / DAY);
  const h = Math.floor((ms % DAY) / HOUR);
  const m = Math.floor((ms % HOUR) / MINUTE);
  if (d >= 1) return h ? t(lang, "spanDH", { d, h }) : t(lang, "spanD", { d });
  if (h >= 1) return m && !rough ? t(lang, "spanHM", { h, m }) : t(lang, "spanH", { h });
  return t(lang, "spanM", { m: Math.max(1, m) });
}

// Calendar date of `ms` in `timeZone`, as a UTC midnight timestamp (so differences count whole days).
function calendarDay(ms, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "numeric", day: "numeric" })
    .formatToParts(new Date(ms))
    .reduce((acc, p) => ({ ...acc, [p.type]: Number(p.value) }), {});
  return { utc: Date.UTC(parts.year, parts.month - 1, parts.day), month: parts.month, day: parts.day };
}

// Intl may put a narrow no-break space before AM/PM; use a plain space.
const plainSpaces = (text) => text.replace(/[\u202f\u00a0]/g, " ");

const intl = (locale, ms, options) => plainSpaces(new Intl.DateTimeFormat(locale, options).format(new Date(ms)));

// English and Traditional Chinese always use 12 hours; the others whatever is usual there.
function clockTime(ms, timeZone, lang) {
  if (lang === "zh-TW") return intl("zh-TW", ms, { hour: "2-digit", minute: "2-digit", hour12: true, timeZone });
  if (lang === "en") return intl("en-US", ms, { hour: "numeric", minute: "2-digit", hour12: true, timeZone });
  return intl(lang, ms, { hour: "numeric", minute: "2-digit", timeZone });
}

export function formatAbsolute(ms, now, timeZone, lang = "zh-TW") {
  const time = clockTime(ms, timeZone, lang);
  const target = calendarDay(ms, timeZone);
  const daysAway = Math.round((target.utc - calendarDay(now, timeZone).utc) / DAY);
  if (daysAway === 0) return `${t(lang, "today")} ${time}`;
  if (daysAway === 1) return `${t(lang, "tomorrow")} ${time}`;
  if (lang === "zh-TW") return `${target.month}月${target.day}日 ${time}`;
  if (lang === "en") return `${intl("en-US", ms, { month: "short", day: "numeric", timeZone })}, ${time}`;
  return intl(lang, ms, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone });
}

export function formatAgo(ms, now, lang = "zh-TW") {
  const diff = now - ms;
  if (diff < MINUTE) return t(lang, "agoNow");
  if (diff < HOUR) return t(lang, "agoMin", { n: Math.floor(diff / MINUTE) });
  if (diff < DAY) return t(lang, "agoHour", { n: Math.floor(diff / HOUR) });
  const n = Math.floor(diff / DAY);
  return t(lang, n === 1 ? "agoDay" : "agoDays", { n });
}

export function formatMoney(n) {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function badgeTextFor(pct, resetsAt, now, mode = "used") {
  if (pct < 100 || resetsAt == null) return `${shownPct(pct, mode)}%`;
  const diff = resetsAt - now;
  if (diff >= DAY) return `${Math.floor(diff / DAY)}d`;
  if (diff >= HOUR) return `${Math.floor(diff / HOUR)}h`;
  return `${Math.max(1, Math.floor(diff / MINUTE))}m`;
}
