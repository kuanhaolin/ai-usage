// Small DOM helpers shared by the popup and the welcome page.
import { LANGUAGES, t } from "./i18n.js";

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

// The page's language also picks its font (assets/theme.css).
const HTML_LANGS = { "zh-TW": "zh-Hant-TW", "zh-CN": "zh-Hans-CN" };
const htmlLang = (lang) => HTML_LANGS[lang] ?? lang;

// Fills every fixed label in the page ([data-i18n], and [data-i18n-label] for aria-label/title).
export function fillLabels(lang) {
  document.documentElement.lang = htmlLang(lang);
  for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(lang, node.dataset.i18n);
  for (const node of document.querySelectorAll("[data-i18n-label]")) {
    const text = t(lang, node.dataset.i18nLabel);
    node.setAttribute("aria-label", text);
    if (node.tagName === "BUTTON") node.title = text;
  }
}

// A menu of all languages, each named in itself. `auto`: the text of a first choice that follows the browser.
export function renderLangSelect(select, value, auto) {
  if (!select.options.length) {
    const choices = auto ? [["auto", auto], ...LANGUAGES] : LANGUAGES;
    for (const [code, name] of choices) {
      const option = el("option", null, name);
      option.value = code;
      if (code !== "auto") option.lang = htmlLang(code);
      select.append(option);
    }
  }
  if (auto) select.options[0].textContent = auto;
  select.value = value;
}

const LOGO_LETTERS = { claude: "C", gemini: "G", chatgpt: "O", muse: "M", grok: "X" };

export const serviceLogo = (service) => el("span", `svc-logo ${service}`, LOGO_LETTERS[service]);
