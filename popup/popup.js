import { buildPopupView, buildGeminiView, buildChatGPTView, buildMuseView, buildGrokView, planTabs, shownSummary } from "../lib/view.js";
import { loadSettings, saveSettings, isShown, REFRESH_CHOICES, POPUP_SCALES, parseRefreshInput } from "../lib/settings.js";
import { resolveLang, t, windowLabel, periodLabel } from "../lib/i18n.js";
import { setAlerts } from "../lib/alerts.js";
import { compactServices, serviceLine } from "../lib/service-line.js";
import { SERVICE_NAMES, grokItems, hasMuseExtra, isThere } from "../lib/services.js";
import { createEnv } from "../lib/env.js";
import { el, fillLabels, renderLangSelect, serviceLogo } from "../lib/dom.js";
import { FEATURES } from "../lib/features.js";

const GEMINI_SHOW_OPTIONS = [
  { id: "gemini_current", key: "winFiveHour" },
  { id: "gemini_weekly", key: "winSevenDay" },
];
// ChatGPT's two limits are named by their length once known (a free plan has a single 30-day one).
const CHATGPT_DEFAULT_WINDOWS = [
  { id: "chatgpt_primary", key: "winFiveHour" },
  { id: "chatgpt_secondary", key: "winSevenDay" },
];
const CHATGPT_EXTRA_OPTIONS = [
  { id: "chatgpt_credits", key: "credits" },
  { id: "chatgpt_resets", key: "resets" },
];
const BASE_SHOW_OPTIONS = [
  { id: "five_hour", key: "winFiveHour" },
  { id: "seven_day", key: "winSevenDay" },
  { id: "credits", key: "credits" },
  { id: "resets", key: "resets" },
];
// Settings shown as a row of buttons: the buttons' data attribute and the setting it sets.
const RADIO_SETTINGS = [
  ["pct-mode", "pctMode"],
  ["layout", "layout"],
  ["size", "size"],
];

const $ = (id) => document.getElementById(id);

const env = await createEnv();
const OPEN_TAB = {
  "open-gemini": () => env.openGemini().catch(() => {}),
  "open-muse": () => env.openMuse().catch(() => {}),
  "open-grok": () => env.openGrok().catch(() => {}),
};
let showingSettings = env.openSettings;
let refreshing = false;
let lang = "zh-TW";

function applyLanguage() {
  fillLabels(lang);
  for (const option of $("refresh-select").options) {
    if (option.value !== "custom") option.textContent = t(lang, "minutesOption", { n: option.value });
  }
}

// ---- Usage view ----
function renderWindow(w) {
  const card = el("section", `card win tier-${w.tier}`);
  const row1 = el("div", "row1");
  row1.append(el("b", null, w.label), el("span", null, w.pctLabel));

  const row2 = el("div", "row2");
  const big = el("span", "big num", w.pctText);
  if (w.unit) big.append(el("small", null, w.unit));
  const segs = el("div", "segs");
  for (let i = 0; i < 10; i++) segs.append(el("i", i < w.segmentsOn ? "on" : null));
  row2.append(big, segs);

  const row3 = el("div", "row3");
  row3.append(el("span", null, w.resetRelative), el("span", "abs", w.resetAbsolute));
  card.append(row1, row2, row3);
  if (w.forecastText) card.append(el("div", "forecast", w.forecastText));
  return card;
}

// `p` is the id prefix of the section: "" for Claude, "gpt-" for ChatGPT, "grok-" and "muse-".
function renderCredits(credits, p) {
  $(p + "credits-val").textContent = credits.valueText;
  $(p + "credits-val").classList.toggle("muted", credits.muted);
  $(p + "credits-val").classList.toggle("words", credits.words === true);
  $(p + "credits-note").textContent = credits.noteText;
  $(p + "credits-limit").hidden = !credits.limitText;
  $(p + "credits-limit").textContent = credits.limitText ?? "";
}

function renderExtra(extra, p = "") {
  $(p + "extra").hidden = !extra;
  if (!extra) return;
  const { credits, resets } = extra;
  $(p + "col-credits").hidden = !credits;
  $(p + "col-resets").hidden = !resets;
  $(p + "extra-vline").hidden = !(credits && resets);
  $(p + "extra-cols").classList.toggle("single", !(credits && resets));
  if (credits) renderCredits(credits, p);
  if (resets) {
    $(p + "resets-val").textContent = resets.valueText;
    $(p + "resets-val").classList.toggle("muted", resets.valueText === t(lang, "unreadable"));
    $(p + "resets-note").textContent = resets.noteText;
  }
  $(p + "resets-exp").hidden = !resets?.expiryText;
  $(p + "resets-exp").textContent = resets?.expiryText ?? "";
}

function renderMessage(message, p = "") {
  $(p + "message").hidden = !message;
  if (!message) return;
  $(p + "message-title").textContent = message.title;
  const isLink = message.action === "link";
  // No action (e.g. a free account): just the text.
  $(p + "message-link").hidden = !isLink;
  $(p + "message-btn").hidden = isLink || message.action == null;
  if (isLink) {
    $(p + "message-link").textContent = message.actionText;
    $(p + "message-link").href = message.actionUrl;
  } else if (message.action) {
    $(p + "message-btn").textContent = message.actionText;
    $(p + "message-btn").dataset.action = message.action;
  }
}

// ---- Settings view ----
function renderSettings(settings, cache, chatgpt, muse, grok, alertsOn) {
  const extraWindows = (cache.data?.windows ?? [])
    .filter((w) => w.id !== "five_hour" && w.id !== "seven_day")
    .map((w) => ({ id: w.id, label: windowLabel(w.id, lang) ?? w.label }));
  const baseOptions = BASE_SHOW_OPTIONS.map(({ id, key }) => ({ id, label: t(lang, key) }));
  const geminiOptions = GEMINI_SHOW_OPTIONS.map(({ id, key }) => ({ id, label: t(lang, key) }));
  const gptWindows = chatgpt.data?.windows?.length
    ? chatgpt.data.windows.map((w) => ({ id: w.id, label: periodLabel(w.windowSeconds, lang) ?? w.label }))
    : CHATGPT_DEFAULT_WINDOWS.map(({ id, key }) => ({ id, label: t(lang, key) }));
  const chatgptOptions = [...gptWindows, ...CHATGPT_EXTRA_OPTIONS.map(({ id, key }) => ({ id, label: t(lang, key) }))];
  const checkbox = ({ id, label }) => {
    const row = el("label", "check");
    const box = el("input");
    box.type = "checkbox";
    box.checked = isShown(settings, id);
    box.dataset.show = id;
    box.addEventListener("change", () => saveSettings({ show: { [id]: box.checked } }, env.storage));
    row.append(box, el("span", null, label));
    return row;
  };
  // One menu per service. They are rebuilt on every change, so keep what is open and what has the focus.
  const list = $("show-list");
  const open = [...list.querySelectorAll("details[open]")].map((menu) => menu.dataset.service);
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset.show : null;
  const menu = (service, options) => {
    const details = el("details", "show-menu");
    details.dataset.service = service;
    details.open = open.includes(service);
    const summary = el("summary");
    summary.dataset.show = service;
    const shown = shownSummary(options.map(({ id }) => id), settings, lang);
    summary.append(serviceLogo(service), el("span", null, SERVICE_NAMES[service]), el("span", "shown", shown));
    details.append(summary, ...options.map(checkbox));
    return details;
  };
  const button = (className, service, text, onClick) => {
    const btn = el("button", className, text);
    btn.type = "button";
    btn.dataset.show = `${service}-button`;
    btn.addEventListener("click", onClick);
    return btn;
  };
  // Any service can be removed and added back. Adding Muse or Grok asks for the permission to use their site.
  const caches = { claude: cache, chatgpt, muse, grok };
  const there = (service) => isThere(service, settings, caches[service]);
  const serviceMenu = (service, options) => {
    if (!there(service)) {
      const row = el("div", "show-menu add-row");
      row.dataset.service = service;
      const add = button("link-btn", service, t(lang, "add"), () => env.addService(service).catch(() => {}));
      row.append(serviceLogo(service), el("span", null, SERVICE_NAMES[service]), add);
      return row;
    }
    const details = menu(service, options);
    details.append(button("link-btn remove-btn", service, t(lang, "remove"), () => env.removeService(service).catch(() => {})));
    return details;
  };
  const grokLabels = { grok_weekly: t(lang, "winSevenDay"), grok_credits: t(lang, "credits"), grok_fast: "Fast", grok_auto: "Auto", grok_expert: "Expert" };
  list.replaceChildren(
    serviceMenu("claude", [...baseOptions, ...extraWindows]),
    serviceMenu("gemini", geminiOptions),
    serviceMenu("chatgpt", chatgptOptions),
    serviceMenu("muse", [
      { id: "muse_weekly", label: t(lang, "winSevenDay") },
      ...(hasMuseExtra(muse?.data) ? [{ id: "muse_extra", label: t(lang, "extraTokens") }] : []),
    ]),
    serviceMenu("grok", grokItems(grok?.data).map((id) => ({ id, label: grokLabels[id] }))),
  );
  if (focused) list.querySelector(`[data-show="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });

  for (const [attr, key] of RADIO_SETTINGS) {
    for (const btn of document.querySelectorAll(`[data-${attr}]`)) {
      btn.setAttribute("aria-checked", String(btn.getAttribute(`data-${attr}`) === settings[key]));
    }
  }

  for (const btn of document.querySelectorAll("[data-alerts]")) {
    btn.setAttribute("aria-checked", String((btn.dataset.alerts === "on") === alertsOn));
  }

  const missing = Object.keys(SERVICE_NAMES).filter((service) => !there(service));
  for (const option of $("badge-select").options) option.hidden = missing.includes(option.value);
  $("badge-select").value = missing.includes(settings.badgeService) ? "auto" : settings.badgeService;
  renderLangSelect($("lang-select"), settings.lang, t(lang, "langAuto"));

  const custom = !REFRESH_CHOICES.includes(settings.refreshMinutes);
  const select = $("refresh-select");
  if (document.activeElement !== select && select.value !== "custom") select.value = custom ? "custom" : String(settings.refreshMinutes);
  const showCustom = select.value === "custom";
  $("custom-wrap").hidden = !showCustom;
  $("refresh-hint").hidden = !showCustom;
  const input = $("refresh-custom");
  if (document.activeElement !== input && input.getAttribute("aria-invalid") !== "true") input.value = String(settings.refreshMinutes);
}

// The services read from an open tab: `p` is "gemini" or "muse".
// Muse's and Grok's extra card: no resets.
function renderExtraCredits(extra, p) {
  $(p + "extra").hidden = !extra;
  if (extra) renderCredits(extra.credits, p);
}

function renderTabService(p, view) {
  $(`${p}-plan`).hidden = !view.plan;
  $(`${p}-plan`).textContent = view.plan ?? "";
  $(`${p}-status`).textContent = view.status;
  $(`${p}-message`).hidden = !view.message;
  if (view.message) {
    // Closed: only the button, without a card around it.
    $(`${p}-message`).classList.toggle("bare", !view.message.title);
    $(`${p}-message-title`).hidden = !view.message.title;
    $(`${p}-message-title`).textContent = view.message.title ?? "";
    $(`${p}-open`).textContent = view.message.actionText;
    $(`${p}-open`).dataset.action = view.message.action;
  }
  $(`${p}-windows`).replaceChildren(...view.windows.map(renderWindow));
  $(`${p}-open-small`).hidden = !(view.canOpen && !view.message);
}

function renderChatGPT(view) {
  $("chatgpt-plan").hidden = !view.plan;
  $("chatgpt-plan").textContent = view.plan ?? "";
  $("chatgpt-status").textContent = refreshing ? t(lang, "statusUpdating") : view.status;
  renderMessage(view.message, "gpt-");
  $("chatgpt-windows").replaceChildren(...view.windows.map(renderWindow));
  renderExtra(view.extra, "gpt-");
}

function renderGrok(view) {
  $("grok-plan").hidden = !view.plan;
  $("grok-plan").textContent = view.plan ?? "";
  $("grok-status").textContent = refreshing ? t(lang, "statusUpdating") : view.status;
  renderMessage(view.message, "grok-");
  $("grok-windows").replaceChildren(...view.windows.map(renderWindow));
  renderExtraCredits(view.extra, "grok-");
}

function renderCompactRows(lines) {
  $("compact-rows").hidden = lines.length === 0;
  $("compact-rows").replaceChildren(
    ...lines.map((line) => {
      const row = el("div", "compact-row");
      row.append(serviceLogo(line.service), el("span", "name", line.name), el("span", "why", line.text));
      if (line.action === "link") {
        const link = el("a", "link-btn", line.shortActionText);
        Object.assign(link, { href: line.actionUrl, target: "_blank", rel: "noopener" });
        row.append(link);
      } else if (OPEN_TAB[line.action]) {
        const btn = el("button", "link-btn", line.shortActionText);
        btn.type = "button";
        btn.addEventListener("click", OPEN_TAB[line.action]);
        row.append(btn);
      }
      return row;
    }),
  );
}

// ---- Render everything ----
async function render() {
  const [settings, cache, gemini, chatgpt, muse, grok] = await Promise.all([
    loadSettings(env.storage),
    env.loadCache(),
    env.loadGemini(),
    env.loadChatGPT(),
    env.loadMuse(),
    env.loadGrok(),
  ]);
  lang = resolveLang(settings.lang, env.browserLanguage);
  const view = buildPopupView(cache, settings, env.now(), env.timeZone, lang);
  // tabOpen is what the background found on its last automatic check (or ⟳).
  const geminiView = buildGeminiView(gemini, settings, env.now(), env.timeZone, lang, { tabOpen: gemini.tabOpen });
  const chatgptView = buildChatGPTView(chatgpt, settings, env.now(), env.timeZone, lang);
  const museView = buildMuseView(muse, settings, env.now(), env.timeZone, lang);
  const grokView = buildGrokView(grok, settings, env.now(), env.timeZone, lang);

  applyLanguage();
  document.documentElement.dataset.theme = view.theme;
  document.documentElement.style.zoom = String(POPUP_SCALES[settings.size]);
  const themeLabel = t(lang, view.theme === "dark" ? "toLight" : "toDark");
  $("btn-theme").textContent = view.theme === "dark" ? "☀" : "☾";
  $("btn-theme").title = themeLabel;
  $("btn-theme").setAttribute("aria-label", themeLabel);
  $("plan").hidden = !view.plan;
  $("plan").textContent = view.plan ?? "";

  $("usage-view").hidden = showingSettings;
  $("settings-view").hidden = !showingSettings;
  if (showingSettings) {
    // Alerts need the setting and the permission, which can also be taken away in chrome://extensions.
    renderSettings(settings, cache, chatgpt, muse, grok, settings.alerts && (await env.hasNotifications()));
    return;
  }
  // "tabs" layout shows one service at a time, but only when two or more have something to show.
  const states = { claude: view.state, gemini: geminiView.state, chatgpt: chatgptView.state, muse: museView.state, grok: grokView.state };
  const visible = Object.keys(states).filter((service) => states[service] !== "hidden");
  const { tabs, active } = planTabs(settings.layout, visible, settings.activeService);
  $("usage-view").classList.toggle("tabs-mode", tabs);
  $("svc-tabs").hidden = !tabs;
  $("svc-tabs").classList.toggle("many", visible.length > 3);
  for (const tab of document.querySelectorAll(".svc-tab")) {
    tab.hidden = !visible.includes(tab.dataset.service);
    tab.setAttribute("aria-selected", String(tab.dataset.service === active));
  }
  $("empty-message").hidden = visible.length > 0;
  const chosen = Object.keys(SERVICE_NAMES).some((service) => isThere(service, settings, { muse, grok }[service]));
  $("empty-title").textContent = t(lang, chosen ? "emptyTitle" : "noneChosen");
  renderTabService("gemini", geminiView);
  renderTabService("muse", museView);
  renderExtraCredits(museView.extra, "muse-");
  renderGrok(grokView);
  renderChatGPT(chatgptView);
  const views = { claude: view, gemini: geminiView, chatgpt: chatgptView, muse: museView, grok: grokView };
  const compact = compactServices({ views, caches: { claude: cache, gemini, chatgpt, muse, grok }, layout: settings.layout });
  renderCompactRows(compact.map((service) => serviceLine(service, views[service], lang)));
  const sectionHidden = (service) => !visible.includes(service) || compact.includes(service) || (tabs && active !== service);
  for (const service of Object.keys(views)) $(`${service}-section`).hidden = sectionHidden(service);
  $("status").textContent = refreshing ? t(lang, "statusUpdating") : view.status;
  // Diagnostics entry point when there is no data to show.
  $("btn-probe").hidden = !FEATURES.probe || !(view.state === "loading" || view.state === "error");
  renderMessage(view.message);
  $("windows").replaceChildren(...view.windows.map(renderWindow));
  renderExtra(view.extra);
}

async function refreshNow(manual = false) {
  if (refreshing) return;
  refreshing = true;
  $("btn-refresh").disabled = true;
  await render();
  try {
    await env.refresh(manual);
  } catch {
    // The background reports failures through the cache; nothing else to do here.
  } finally {
    refreshing = false;
    $("btn-refresh").disabled = false;
    await render();
  }
}

// ---- Events ----
$("btn-refresh").addEventListener("click", () => refreshNow(true));
// Hidden while the data probe is not included (lib/features.js).
$("probe-settings").hidden = !FEATURES.probe;
const openProbe = () => {
  if (!FEATURES.probe) return;
  const url = globalThis.chrome?.runtime?.getURL ? chrome.runtime.getURL("debug/probe.html") : "../debug/probe.html";
  window.open(url, "_blank");
};
$("btn-probe").addEventListener("click", openProbe);
$("btn-probe-settings").addEventListener("click", openProbe);
$("btn-theme").addEventListener("click", async () => {
  const { theme } = await loadSettings(env.storage);
  await saveSettings({ theme: theme === "dark" ? "light" : "dark" }, env.storage);
});
$("btn-settings").addEventListener("click", () => {
  showingSettings = !showingSettings;
  render();
});
$("btn-back").addEventListener("click", () => {
  showingSettings = false;
  render();
});
for (const p of ["gemini", "muse"]) {
  const open = OPEN_TAB[`open-${p}`];
  $(`${p}-open-small`).addEventListener("click", open);
  $(`${p}-open`).addEventListener("click", (e) => (e.currentTarget.dataset.action === "retry" ? refreshNow(true) : open()));
}
$("empty-open-settings").addEventListener("click", () => {
  showingSettings = true;
  render();
});
$("gpt-message-btn").addEventListener("click", () => refreshNow(true));
$("grok-message-btn").addEventListener("click", (e) => (OPEN_TAB[e.currentTarget.dataset.action] ?? (() => refreshNow(true)))());
$("message-btn").addEventListener("click", () => {
  if ($("message-btn").dataset.action === "settings") {
    showingSettings = true;
    render();
  } else {
    refreshNow(true);
  }
});
for (const [attr, key] of RADIO_SETTINGS) {
  for (const btn of document.querySelectorAll(`[data-${attr}]`)) {
    btn.addEventListener("click", () => saveSettings({ [key]: btn.getAttribute(`data-${attr}`) }, env.storage));
  }
}
for (const btn of document.querySelectorAll("[data-alerts]")) {
  btn.addEventListener("click", () => setAlerts(btn.dataset.alerts === "on", env));
}
for (const tab of document.querySelectorAll(".svc-tab")) {
  tab.addEventListener("click", () => saveSettings({ activeService: tab.dataset.service }, env.storage));
}
$("badge-select").addEventListener("change", (e) => saveSettings({ badgeService: e.target.value }, env.storage));
$("lang-select").addEventListener("change", (e) => saveSettings({ lang: e.target.value }, env.storage));
$("refresh-select").addEventListener("change", async (e) => {
  const value = e.target.value;
  if (value === "custom") {
    await render(); // shows the minutes field; focus() does nothing while it is hidden
    $("refresh-custom").focus();
    $("refresh-custom").select(); // typing replaces the current value instead of appending to it
  } else {
    saveSettings({ refreshMinutes: Number(value) }, env.storage);
  }
});
$("refresh-custom").addEventListener("input", (e) => {
  const minutes = parseRefreshInput(e.target.value);
  const invalid = minutes == null;
  e.target.setAttribute("aria-invalid", String(invalid));
  $("refresh-hint").classList.toggle("invalid", invalid);
  if (!invalid) saveSettings({ refreshMinutes: minutes }, env.storage);
});

env.onChange(render);
setInterval(render, 60_000);
await render();
if (!env.openSettings) refreshNow();
