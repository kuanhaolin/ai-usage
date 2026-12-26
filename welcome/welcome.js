// The page shown once after installing: pick a language, pin the icon, pick the services and see which of
// them can be read, turn on alerts.
import { setAlerts } from "../lib/alerts.js";
import { el, fillLabels, renderLangSelect, serviceLogo } from "../lib/dom.js";
import { createEnv } from "../lib/env.js";
import { resolveLang, t } from "../lib/i18n.js";
import { serviceLine } from "../lib/service-line.js";
import { SERVICE_NAMES, isThere } from "../lib/services.js";
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from "../lib/settings.js";
import { buildPopupView, buildGeminiView, buildChatGPTView, buildMuseView, buildGrokView } from "../lib/view.js";

const PIN_CHECK_MS = 2000;
const env = await createEnv();
const refresh = () => env.refresh(true).catch(() => {}); // failures reach the page through storage

const ACTIONS = {
  "open-gemini": () => env.openGemini().catch(() => {}),
  "open-muse": () => env.openMuse().catch(() => {}),
  "open-grok": () => env.openGrok().catch(() => {}),
};

// Muse and Grok ask for the permission to use their site. If that is refused nothing changes, so the
// page is drawn again to take the tick back.
async function pick(service, on) {
  await (on ? env.addService(service) : env.removeService(service)).catch(() => {});
  await render();
}

function renderService(line, picked, lang) {
  const row = el("div", "service");
  const label = el("label", "pick");
  const box = el("input");
  box.type = "checkbox";
  box.checked = picked;
  box.dataset.service = line.service;
  box.addEventListener("change", () => pick(line.service, box.checked));
  label.append(box, serviceLogo(line.service), el("span", "name", line.name));
  row.append(label, el("span", "text", line.text));
  if (!picked) return row;
  if (line.ok) {
    row.append(el("span", "state ok", t(lang, "welcomeRead")));
  } else if (line.action === "link") {
    const link = el("a", "action-btn", line.actionText);
    Object.assign(link, { href: line.actionUrl, target: "_blank", rel: "noopener" });
    row.append(link);
  } else if (line.action) {
    const btn = el("button", "action-btn", line.actionText);
    btn.type = "button";
    btn.addEventListener("click", ACTIONS[line.action] ?? refresh);
    row.append(btn);
  }
  return row;
}

async function render() {
  const [settings, claude, gemini, chatgpt, muse, grok, pinned, allowed] = await Promise.all([
    loadSettings(env.storage),
    env.loadCache(),
    env.loadGemini(),
    env.loadChatGPT(),
    env.loadMuse(),
    env.loadGrok(),
    env.isPinned(),
    env.hasNotifications(),
  ]);
  const lang = resolveLang(settings.lang, env.browserLanguage);
  fillLabels(lang);
  renderLangSelect($("lang-select"), lang);

  $("pin-state").hidden = pinned == null;
  $("pin-state").textContent = t(lang, pinned ? "welcomePinned" : "welcomeNotPinned");
  $("pin-state").classList.toggle("ok", pinned === true);

  // All services are listed here, whatever is ticked for the popup.
  const all = { ...settings, show: DEFAULT_SETTINGS.show };
  // Gemini, Muse and a free Grok account with no page open: say what they need, since this is where people first meet them.
  const tabLine = (service, view) => {
    const line = serviceLine(service, view, lang);
    return view.state === "missing" || view.state === "closed" ? { ...line, text: t(lang, "needsPage") } : line;
  };
  const lines = [
    serviceLine("claude", buildPopupView(claude, all, env.now(), env.timeZone, lang), lang),
    serviceLine("chatgpt", buildChatGPTView(chatgpt, all, env.now(), env.timeZone, lang), lang),
    tabLine("gemini", buildGeminiView(gemini, all, env.now(), env.timeZone, lang, { tabOpen: gemini.tabOpen })),
    tabLine("muse", buildMuseView(muse, all, env.now(), env.timeZone, lang)),
    tabLine("grok", buildGrokView(grok, all, env.now(), env.timeZone, lang)),
  ];
  // Before a service is picked: only what it needs.
  const needs = { gemini: "needsPage", muse: "needsPage", grok: "grokNeeds" };
  const rows = lines.map((line) => {
    const picked = isThere(line.service, settings, { muse, grok }[line.service]);
    if (!picked) line.text = needs[line.service] ? t(lang, needs[line.service]) : "";
    return renderService(line, picked, lang);
  });
  // The rows are new each time: keep the focus where it was.
  const focused = document.activeElement?.dataset.service;
  $("services").replaceChildren(...rows);
  if (focused) $("services").querySelector(`[data-service="${focused}"]`)?.focus({ preventScroll: true });

  const alertsOn = settings.alerts && allowed;
  for (const btn of document.querySelectorAll("[data-alerts]")) {
    btn.setAttribute("aria-checked", String((btn.dataset.alerts === "on") === alertsOn));
  }
}

function $(id) {
  return document.getElementById(id);
}

$("lang-select").addEventListener("change", (e) => saveSettings({ lang: e.target.value }, env.storage));
for (const btn of document.querySelectorAll("[data-alerts]")) {
  btn.addEventListener("click", () => setAlerts(btn.dataset.alerts === "on", env));
}
// Coming back from signing in somewhere: read everything again.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
// Chrome has no event for pinning in the versions this supports.
let pinnedBefore = await env.isPinned();
setInterval(async () => {
  if (document.hidden) return;
  const pinned = await env.isPinned();
  if (pinned !== pinnedBefore) {
    pinnedBefore = pinned;
    await render();
  }
}, PIN_CHECK_MS);

env.onChange(render);
await render();
