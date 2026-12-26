// Turns the cached data + settings into exactly what the popup and the toolbar badge show.
// `lang` is a code from LANGUAGES in i18n.js ("zh-TW" by default); the caller resolves "auto" against the browser language.
import {
  tierOf,
  shownPct,
  segmentsFor,
  formatRelativeReset,
  formatSpan,
  formatAbsolute,
  formatAgo,
  formatMoney,
  badgeTextFor,
} from "./format.js";
import { isShown } from "./settings.js";
import { t, windowLabel, periodLabel, STRINGS } from "./i18n.js";
import { GEMINI_STALE_MS } from "./gemini.js";
import { forecast } from "./forecast.js";
import { SERVICE_NAMES, AUTO_ORDER, badgeWindow, isReadable, hasMuseExtra, isServiceOn, isThere } from "./services.js";

const ERROR_KINDS = ["not_logged_in", "blocked", "network", "unexpected_shape", "org_ambiguous", "no_org"];

// Chinese error texts, kept for callers that only need the default language.
export const ERROR_TEXT = Object.fromEntries(ERROR_KINDS.map((k) => [k, STRINGS["zh-TW"][`err_${k}`]]));

export const BADGE_COLORS = { ok: "#3E9A63", mid: "#C9744A", hot: "#E5484D", gray: "#6B6E75" };

const LOGIN_URL = "https://claude.ai/login";

const errorText = (kind, lang) => t(lang, ERROR_KINDS.includes(kind) ? `err_${kind}` : "err_unexpected_shape");
const staleText = (fetchedAt, now, lang) => t(lang, "staleAgo", { ago: formatAgo(fetchedAt, now, lang) });
const freshText = (fetchedAt, now, lang) => {
  const ago = formatAgo(fetchedAt, now, lang);
  return ago === t(lang, "agoNow") ? t(lang, "updatedJustNow") : t(lang, "updatedAgo", { ago });
};
// A free Claude account: there are no limits to report. A free Grok account: its page isn't open.
const isFree = (data) => data.plan === "Free" && data.windows.length === 0;
// Gemini and Muse are only read while their tab answers.
const isOld = (data, refreshMinutes, now) => now - data.fetchedAt > refreshMinutes * 60_000 + GEMINI_STALE_MS;
const resetPassed = (w, now) => w.resetsAt != null && w.resetsAt <= now;
// ChatGPT windows carry their length in seconds and are named by it; the others by their id.
export const labelOf = (w, lang) =>
  w.labels?.join(t(lang, "listJoin")) || (w.windowSeconds != null && periodLabel(w.windowSeconds, lang)) || windowLabel(w.id, lang) || w.label;

// A free Grok account has a number of questions, which are shown as such and not as a percentage.
const isCount = (w) => w.total != null;
export const countText = (w, lang) => t(lang, "countLeft", { left: w.left, total: w.total });
export const countWhen = (w, now, lang) => {
  if (w.resetsAt != null) return formatRelativeReset(w.resetsAt, now, lang);
  return w.perSeconds ? t(lang, "everySpan", { span: t(lang, "spanH", { h: Math.round(w.perSeconds / 3600) }) }) : "";
};

// The limits that are ticked in settings. Grok's Auto and Expert become one while their numbers are the same.
export function shownWindows(data, settings) {
  const same = (a, b) => isCount(a) && ["left", "total", "perSeconds", "resetsAt"].every((key) => a[key] === b[key]);
  const out = [];
  for (const w of data.windows.filter(({ id }) => isShown(settings, id))) {
    const twin = w.id === "grok_expert" ? out.findIndex((other) => other.id === "grok_auto" && same(other, w)) : -1;
    if (twin >= 0) out[twin] = { ...out[twin], labels: [out[twin].label, w.label] };
    else out.push(w);
  }
  return out;
}

function forecastText(w, fetchedAt, now, lang) {
  const f = forecast(w, fetchedAt, now);
  if (!f) return "";
  const early = formatSpan(f.earlyMs, lang, { rough: true });
  const left = f.emptyAt - now;
  return left < 60_000 ? t(lang, "forecastSoon", { early }) : t(lang, "forecast", { span: formatSpan(left, lang), early });
}

// `fetchedAt`: when fresh data was read, for the forecast; null for old data, which gets none.
function windowView(w, now, timeZone, lang, { mode, fetchedAt }) {
  const label = labelOf(w, lang);
  const pctLabel = t(lang, mode === "left" ? "left" : "used");
  if (resetPassed(w, now)) {
    return { id: w.id, label, pctText: "—", unit: "", pctLabel, tier: "none", segmentsOn: 0, resetRelative: t(lang, "resetPassed"), resetAbsolute: "", forecastText: "" };
  }
  const started = w.resetsAt != null;
  if (isCount(w)) {
    return {
      id: w.id,
      label,
      pctText: String(w.left),
      unit: t(lang, "countOf", { total: w.total }),
      countText: countText(w, lang),
      pctLabel: t(lang, "left"),
      tier: tierOf(w.usedPct),
      segmentsOn: segmentsFor(shownPct(w.usedPct, "left")),
      resetRelative: countWhen(w, now, lang),
      resetAbsolute: started ? formatAbsolute(w.resetsAt, now, timeZone, lang) : "",
      forecastText: "",
    };
  }
  return {
    id: w.id,
    label,
    pctText: String(shownPct(w.usedPct, mode)),
    unit: "%",
    pctLabel,
    tier: tierOf(w.usedPct), // always by what is used: red means nearly out
    segmentsOn: segmentsFor(mode === "left" ? shownPct(w.usedPct, mode) : w.usedPct),
    resetRelative: started ? formatRelativeReset(w.resetsAt, now, lang) : t(lang, "notStarted"),
    resetAbsolute: started ? formatAbsolute(w.resetsAt, now, timeZone, lang) : "",
    forecastText: fetchedAt != null ? forecastText(w, fetchedAt, now, lang) : "",
  };
}

function creditsView(c, lang) {
  const unreadable = t(lang, "unreadable");
  if (!c) return { valueText: unreadable, noteText: "", limitText: null, muted: true };
  let limitText = null;
  if (c.monthlyLimit != null) limitText = t(lang, "monthlyLimit", { amount: formatMoney(c.monthlyLimit) });
  else if (c.unlimited) limitText = t(lang, "noLimit");
  // Switched off on claude.ai: still show what is left, marked as off.
  if (!c.enabled) {
    return c.balance == null
      ? { valueText: unreadable, noteText: t(lang, "off"), limitText, muted: true }
      : { valueText: formatMoney(c.balance), noteText: t(lang, "off"), limitText, muted: false };
  }
  const noteText = c.spentThisMonth != null ? t(lang, "spent", { amount: formatMoney(c.spentThisMonth) }) : "";
  if (c.balance == null) return { valueText: unreadable, noteText, limitText, muted: true };
  return { valueText: formatMoney(c.balance), noteText, limitText, muted: false };
}

function resetsView(r, now, timeZone, lang) {
  if (!r) return { valueText: t(lang, "unreadable"), noteText: "", expiryText: null };
  if (r.available === 0) return { valueText: "0", noteText: t(lang, "noResets"), expiryText: null };
  return {
    valueText: String(r.available),
    noteText: t(lang, "available"),
    expiryText: r.nextExpiresAt != null ? t(lang, "expiry", { when: formatAbsolute(r.nextExpiresAt, now, timeZone, lang) }) : null,
  };
}

export function buildPopupView(cache, settings, now, timeZone, lang = "zh-TW") {
  const { data, lastError } = cache;
  const base = { theme: settings.theme, plan: data?.plan ?? null, status: "", windows: [], extra: null, message: null };

  // Removed, or nothing of Claude's is ticked in settings: the popup leaves the Claude section out.
  if (!isServiceOn("claude", settings, data)) return { ...base, state: "hidden" };

  if (lastError?.kind === "not_logged_in") {
    const message = { title: errorText("not_logged_in", lang), actionText: t(lang, "goClaude"), actionUrl: LOGIN_URL, action: "link" };
    return { ...base, state: "login", message };
  }
  if (!data) {
    if (lastError) {
      return { ...base, state: "error", message: { title: errorText(lastError.kind, lang), actionText: t(lang, "retry"), action: "retry" } };
    }
    return { ...base, state: "loading", status: t(lang, "statusLoading") };
  }

  const status = lastError ? staleText(data.fetchedAt, now, lang) : freshText(data.fetchedAt, now, lang);
  if (isFree(data)) return { ...base, state: "free", status, message: { title: t(lang, "claudeFree"), action: null } };

  const how = { mode: settings.pctMode, fetchedAt: lastError ? null : data.fetchedAt };
  const windows = data.windows.filter((w) => isShown(settings, w.id)).map((w) => windowView(w, now, timeZone, lang, how));
  const credits = isShown(settings, "credits") ? creditsView(data.credits, lang) : null;
  const resets = isShown(settings, "resets") ? resetsView(data.resets, now, timeZone, lang) : null;
  return {
    ...base,
    state: lastError ? "stale" : "ok",
    status,
    windows,
    extra: credits || resets ? { credits, resets } : null,
  };
}

const geminiErrorText = (kind, lang) => t(lang, kind === "unsupported_lang" ? "geminiLang" : "geminiParseFailed");

// Gemini section. `gemini` is { data: GeminiData | null, lastError: null | { kind } } from storage.
// `tabOpen`: whether a gemini.google.com/usage tab is open right now (undefined if unknown).
export function buildGeminiView(gemini, settings, now, timeZone, lang = "zh-TW", { tabOpen } = {}) {
  const shown = ["gemini_current", "gemini_weekly"].filter((id) => isShown(settings, id));
  const data = gemini?.data ?? null;
  const base = { plan: data?.plan ?? null, status: "", windows: [], message: null, canOpen: false };
  if (!isServiceOn("gemini", settings, data)) return { ...base, state: "hidden" };
  const errorMessage = gemini?.lastError
    ? { title: geminiErrorText(gemini.lastError.kind, lang), actionText: t(lang, "openGemini"), action: "open-gemini" }
    : null;
  // The page is open but nothing on it could be read, ever.
  if (!data && errorMessage && tabOpen !== false) return { ...base, state: "error", message: errorMessage };
  if (!data) {
    return { ...base, state: "missing", message: { title: t(lang, "needsPage"), actionText: t(lang, "openGemini"), action: "open-gemini" } };
  }
  // The usage tab is closed: its numbers would only go out of date, so show none, just the button.
  if (tabOpen === false) {
    return { ...base, state: "closed", message: { title: null, actionText: t(lang, "openGemini"), action: "open-gemini" } };
  }
  const stale = isOld(data, settings.refreshMinutes, now);
  const how = { mode: settings.pctMode, fetchedAt: stale || errorMessage ? null : data.fetchedAt };
  const windows = data.windows.filter((w) => shown.includes(w.id)).map((w) => windowView(w, now, timeZone, lang, how));
  const ago = formatAgo(data.fetchedAt, now, lang);
  const status = stale ? t(lang, "geminiStale", { ago }) : freshText(data.fetchedAt, now, lang);
  return { ...base, state: stale ? "stale" : "ok", status, windows, message: errorMessage, canOpen: stale || errorMessage != null };
}

// ChatGPT (Codex) section. `cache` has the same shape as Claude's: { data, lastAttemptAt, lastError }.
const CHATGPT_LOGIN_URL = "https://chatgpt.com/auth/login";
const CHATGPT_ERROR_KINDS = ["not_logged_in", "blocked", "network", "unexpected_shape", "account_mismatch"];

const gptErrorText = (kind, lang) => t(lang, CHATGPT_ERROR_KINDS.includes(kind) ? `gpt_err_${kind}` : "gpt_err_unexpected_shape");

function gptCreditsView(c, lang) {
  const unreadable = { valueText: t(lang, "unreadable"), noteText: "", limitText: null, muted: true };
  if (!c) return unreadable;
  if (c.unlimited) return { valueText: t(lang, "unlimitedCredits"), noteText: "", limitText: null, muted: false };
  if (c.balance == null) return unreadable;
  return { valueText: formatMoney(c.balance), noteText: "", limitText: null, muted: false };
}

// How many tokens are left, out of Muse's own words, in whatever language its site is in: "剩餘 50 億個符元"
// → "50億", "1.2B tokens left" → "1.2B". Null for a unit that isn't known, or
// for two of them ("50 億 3000 萬"): only a part of it would be wrong.
const TOKENS_LEFT =
  /(?<![\d.,]|[億亿억萬万만兆조]\s*)(\d[\d.,]*)\s*(?:([億亿억萬万만兆조]+)(?!\s*\d)|([KMBT])(?!\p{L})|((?:Mrd|Mio)\b\.?)|(?=個|个|개|符元|tokens?\b|トークン|토큰|jetons\b))/iu;
function tokensLeft(text) {
  const [, number, cjk, letter, word] = TOKENS_LEFT.exec(text ?? "") ?? [];
  if (!number) return null;
  return word ? `${number} ${word}` : number + (cjk ?? letter ?? "");
}

// `words`: a phrase instead of a number, so shown smaller.
function museExtraView({ balance, text }) {
  const left = tokensLeft(text);
  return { valueText: left ?? text ?? formatMoney(balance), noteText: "", limitText: null, muted: false, words: left == null && text != null };
}

export function buildChatGPTView(cache, settings, now, timeZone, lang = "zh-TW") {
  const { data, lastError } = cache;
  const base = { plan: data?.plan ?? null, status: "", windows: [], extra: null, message: null };
  if (!isServiceOn("chatgpt", settings, data)) return { ...base, state: "hidden" };

  if (lastError?.kind === "not_logged_in") {
    const message = { title: gptErrorText("not_logged_in", lang), actionText: t(lang, "goChatGPT"), actionUrl: CHATGPT_LOGIN_URL, action: "link" };
    return { ...base, state: "login", message };
  }
  if (!data) {
    if (lastError) {
      return { ...base, state: "error", message: { title: gptErrorText(lastError.kind, lang), actionText: t(lang, "retry"), action: "retry" } };
    }
    return { ...base, state: "loading", status: t(lang, "statusLoading") };
  }

  const status = lastError ? staleText(data.fetchedAt, now, lang) : freshText(data.fetchedAt, now, lang);
  const how = { mode: settings.pctMode, fetchedAt: lastError ? null : data.fetchedAt };
  const windows = data.windows.filter((w) => isShown(settings, w.id)).map((w) => windowView(w, now, timeZone, lang, how));
  const credits = isShown(settings, "chatgpt_credits") ? gptCreditsView(data.credits, lang) : null;
  const resets = isShown(settings, "chatgpt_resets") ? resetsView(data.resets, now, timeZone, lang) : null;
  return { ...base, state: lastError ? "stale" : "ok", status, windows, extra: credits || resets ? { credits, resets } : null };
}

// Muse section. `muse` is { data, lastError, tabOpen } from storage, or null before it was added.
const MUSE_ERROR_KINDS = ["not_logged_in", "network", "unexpected_shape"];
const museErrorText = (kind, lang) => t(lang, MUSE_ERROR_KINDS.includes(kind) ? `muse_err_${kind}` : "muse_err_unexpected_shape");

export function buildMuseView(muse, settings, now, timeZone, lang = "zh-TW") {
  const { data = null, lastError = null, tabOpen } = muse ?? {};
  const base = { plan: data?.plan ?? null, status: "", windows: [], extra: null, message: null, canOpen: false };
  if (!muse || !isServiceOn("muse", settings, data)) return { ...base, state: "hidden" };
  const open = (key) => ({ title: key ? t(lang, key) : null, actionText: t(lang, "openMuse"), action: "open-muse" });
  if (tabOpen === false) return data ? { ...base, state: "closed", message: open(null) } : { ...base, state: "missing", message: open("needsPage") };
  if (lastError?.kind === "not_logged_in") return { ...base, state: "login", message: open("muse_err_not_logged_in") };
  const errorMessage = lastError ? { title: museErrorText(lastError.kind, lang), actionText: t(lang, "retry"), action: "retry" } : null;
  if (!data) return errorMessage ? { ...base, state: "error", message: errorMessage } : { ...base, state: "loading", status: t(lang, "statusLoading") };
  const old = isOld(data, settings.refreshMinutes, now);
  const stale = old || lastError != null;
  const how = { mode: settings.pctMode, fetchedAt: stale ? null : data.fetchedAt };
  const windows = data.windows.filter((w) => isShown(settings, w.id)).map((w) => windowView(w, now, timeZone, lang, how));
  const status = lastError
    ? staleText(data.fetchedAt, now, lang)
    : old
      ? t(lang, "geminiStale", { ago: formatAgo(data.fetchedAt, now, lang) })
      : freshText(data.fetchedAt, now, lang);
  // A changed site doesn't pass by itself like a network problem does, so that is said too.
  const message = lastError && lastError.kind !== "network" ? errorMessage : null;
  const extra = isShown(settings, "muse_extra") && hasMuseExtra(data) ? { credits: museExtraView(data.extra), resets: null } : null;
  return { ...base, state: stale ? "stale" : "ok", status, windows, extra, message, canOpen: old && !lastError };
}

// Grok section. `cache` has the same shape as Claude's, or is null before Grok was added.
const GROK_ERROR_KINDS = ["not_logged_in", "blocked", "network", "unexpected_shape"];
const grokErrorText = (kind, lang) => t(lang, GROK_ERROR_KINDS.includes(kind) ? `grok_err_${kind}` : "grok_err_unexpected_shape");

// A "free plan" answer from before says nothing once grok.com refuses to answer (offline is fine).
const usableGrok = ({ data, lastError }) => (data && isFree(data) && lastError && lastError.kind !== "network" ? null : data);

export function buildGrokView(cache, settings, now, timeZone, lang = "zh-TW") {
  const { lastError = null } = cache ?? {};
  const data = cache ? usableGrok(cache) : null;
  const base = { plan: data?.plan ?? null, status: "", windows: [], extra: null, message: null };
  if (!cache || !isServiceOn("grok", settings, data)) return { ...base, state: "hidden" };
  if (lastError?.kind === "not_logged_in") {
    const message = { title: grokErrorText("not_logged_in", lang), actionText: t(lang, "goGrok"), actionUrl: "https://grok.com/", action: "link" };
    return { ...base, state: "login", message };
  }
  if (!data) {
    if (!lastError) return { ...base, state: "loading", status: t(lang, "statusLoading") };
    return { ...base, state: "error", message: { title: grokErrorText(lastError.kind, lang), actionText: t(lang, "retry"), action: "retry" } };
  }
  if (isFree(data)) {
    return { ...base, state: "missing", message: { title: t(lang, "needsPage"), actionText: t(lang, "openGrok"), action: "open-grok" } };
  }
  const status = lastError ? staleText(data.fetchedAt, now, lang) : freshText(data.fetchedAt, now, lang);
  const how = { mode: settings.pctMode, fetchedAt: lastError ? null : data.fetchedAt };
  const windows = shownWindows(data, settings).map((w) => windowView(w, now, timeZone, lang, how));
  const extra = isShown(settings, "grok_credits") && data.credits ? { credits: creditsView({ ...data.credits, enabled: true }, lang), resets: null } : null;
  return { ...base, state: lastError ? "stale" : "ok", status, windows, extra };
}

// Tabs layout: tabs only when two or more services have something to show. The remembered tab is
// used when its service is visible, otherwise the first visible one.
export function planTabs(layout, visible, activeService) {
  return {
    tabs: layout === "tabs" && visible.length >= 2,
    active: visible.includes(activeService) ? activeService : (visible[0] ?? null),
  };
}

// Settings: how many of a service's items (`ids`) the popup shows.
export function shownSummary(ids, settings, lang = "zh-TW") {
  const count = ids.filter((id) => isShown(settings, id)).length;
  if (count === ids.length) return t(lang, "showAll");
  return count === 0 ? t(lang, "showNone") : `${count}/${ids.length}`;
}

// ---- Toolbar badge ----

const grayBadge = (text, title) => ({ text, color: BADGE_COLORS.gray, title });

// `auto`: the badge picked the service itself, so every title names it. Otherwise only the
// percentages do, except Claude's.
function percentBadge(service, w, { stale, staleTitle, auto, mode }, now, lang) {
  const name = SERVICE_NAMES[service];
  const say = (text) => (auto ? t(lang, "svcPrefix", { service: name, text }) : text);
  if (resetPassed(w, now)) return grayBadge("!", say(t(lang, "resetPassed")));
  const out = w.usedPct >= 100 && w.resetsAt != null; // then the badge counts down
  const text = isCount(w) && !out ? String(w.left) : badgeTextFor(w.usedPct, w.resetsAt, now, mode);
  if (stale) return grayBadge(text, say(staleTitle));
  const when = w.resetsAt != null ? formatRelativeReset(w.resetsAt, now, lang) : t(lang, "notStarted");
  const label = auto || service !== "claude" ? `${name} ${labelOf(w, lang)}` : labelOf(w, lang);
  if (isCount(w)) return { text, color: BADGE_COLORS[tierOf(w.usedPct)], title: t(lang, "svcPrefix", { service: label, text: countText(w, lang) }) };
  const title = t(lang, mode === "left" ? "badgeTitleLeft" : "badgeTitle", { label, pct: shownPct(w.usedPct, mode), when });
  return { text, color: BADGE_COLORS[tierOf(w.usedPct)], title };
}

function claudeBadge(cache, { auto, mode }, now, lang) {
  const { data, lastError } = cache;
  if (lastError?.kind === "not_logged_in") return grayBadge("!", errorText("not_logged_in", lang));
  if (!data) return lastError ? grayBadge("!", errorText(lastError.kind, lang)) : grayBadge("", t(lang, "appTitle"));
  if (isFree(data)) return grayBadge("", t(lang, "claudeFreeBadge"));
  const w = badgeWindow("claude", data);
  if (!w) return grayBadge("!", t(lang, "badgeMissing", { label: windowLabel("five_hour", lang) }));
  return percentBadge("claude", w, { stale: lastError != null, staleTitle: staleText(data.fetchedAt, now, lang), auto, mode }, now, lang);
}

function chatgptBadge(cache, { auto, mode }, now, lang) {
  const { data, lastError } = cache;
  if (lastError?.kind === "not_logged_in") return grayBadge("!", gptErrorText("not_logged_in", lang));
  if (!data) return lastError ? grayBadge("!", gptErrorText(lastError.kind, lang)) : grayBadge("", t(lang, "appTitle"));
  // 5 hours on a paid plan, the single 30-day limit on the free plan.
  const w = badgeWindow("chatgpt", data);
  if (!w) return grayBadge("!", gptErrorText("unexpected_shape", lang));
  return percentBadge("chatgpt", w, { stale: lastError != null, staleTitle: staleText(data.fetchedAt, now, lang), auto, mode }, now, lang);
}

// Never read yet: what it needs. Read before: only that the page isn't open.
const notOpenText = (service, data, lang) => t(lang, "svcPrefix", { service, text: t(lang, data ? "pageNotOpen" : "needsPage") });

function geminiBadge(gemini, { auto, mode, refreshMinutes }, now, lang) {
  const data = gemini?.data ?? null;
  if (!data) {
    const unread = gemini?.lastError && gemini.tabOpen !== false;
    return grayBadge("!", unread ? geminiErrorText(gemini.lastError.kind, lang) : notOpenText("Gemini", data, lang));
  }
  if (gemini.tabOpen === false) return grayBadge("!", notOpenText("Gemini", data, lang));
  const w = badgeWindow("gemini", data);
  if (!w) return grayBadge("!", t(lang, "badgeMissing", { label: windowLabel("gemini_current", lang) }));
  const stale = isOld(data, refreshMinutes, now);
  const staleTitle = t(lang, "geminiStale", { ago: formatAgo(data.fetchedAt, now, lang) });
  return percentBadge("gemini", w, { stale, staleTitle, auto, mode }, now, lang);
}

function museBadge(muse, { auto, mode, refreshMinutes }, now, lang) {
  const { data, lastError, tabOpen } = muse;
  if (tabOpen === false) return grayBadge("!", notOpenText("Muse", data, lang));
  if (lastError && (!data || lastError.kind === "not_logged_in")) return grayBadge("!", museErrorText(lastError.kind, lang));
  if (!data) return grayBadge("", t(lang, "appTitle"));
  const stale = lastError != null || isOld(data, refreshMinutes, now);
  const staleTitle = lastError ? staleText(data.fetchedAt, now, lang) : t(lang, "geminiStale", { ago: formatAgo(data.fetchedAt, now, lang) });
  return percentBadge("muse", badgeWindow("muse", data), { stale, staleTitle, auto, mode }, now, lang);
}

function grokBadge(cache, { auto, mode }, now, lang) {
  const { lastError } = cache;
  const data = usableGrok(cache);
  if (lastError && (!data || lastError.kind === "not_logged_in")) return grayBadge("!", grokErrorText(lastError.kind, lang));
  if (!data) return grayBadge("", t(lang, "appTitle"));
  if (isFree(data)) return grayBadge("!", notOpenText("Grok", null, lang));
  const how = { stale: lastError != null, staleTitle: staleText(data.fetchedAt, now, lang), auto, mode };
  return percentBadge("grok", badgeWindow("grok", data), how, now, lang);
}

// "auto": the first readable service among those with something ticked in settings (all of them when
// nothing is). Null when none can be read. Only services that are there count.
function autoService(caches, settings) {
  const there = AUTO_ORDER.filter((service) => isThere(service, settings, caches[service]));
  const on = there.filter((service) => isServiceOn(service, settings, caches[service]?.data));
  return (on.length ? on : there).find((service) => isReadable(service, caches[service])) ?? null;
}

const EMPTY_BADGE_CACHE = { data: null, lastAttemptAt: null, lastError: null };

// `caches`: { claude: Cache, chatgpt: Cache, gemini: { data, lastError, tabOpen }, muse: the same or null,
// grok: Cache or null }.
export function buildToolbarBadge(caches, settings, now, lang = "zh-TW") {
  const { claude = EMPTY_BADGE_CACHE, chatgpt = EMPTY_BADGE_CACHE, gemini, muse, grok } = caches;
  const auto = settings.badgeService === "auto" || !isThere(settings.badgeService, settings, caches[settings.badgeService]);
  const service = auto ? autoService(caches, settings) : settings.badgeService;
  const how = { auto, mode: settings.pctMode, refreshMinutes: settings.refreshMinutes };
  if (service === "claude") return claudeBadge(claude, how, now, lang);
  if (service === "chatgpt") return chatgptBadge(chatgpt, how, now, lang);
  if (service === "gemini") return geminiBadge(gemini, how, now, lang);
  if (service === "muse") return museBadge(muse, how, now, lang);
  if (service === "grok") return grokBadge(grok, how, now, lang);
  // Nothing readable: blank until the first read has been tried, then point to the popup. Gemini and
  // Muse aren't asked by the extension, so on their own there is nothing to wait for.
  const there = AUTO_ORDER.filter((s) => isThere(s, settings, caches[s]));
  const asked = [["claude", claude], ["chatgpt", chatgpt], ["grok", grok]].filter(([s]) => there.includes(s));
  const tried = there.length > 0 && (asked.length === 0 || asked.some(([, cache]) => cache.lastAttemptAt != null));
  return tried ? grayBadge("!", t(lang, "badgeNone")) : grayBadge("", t(lang, "appTitle"));
}
