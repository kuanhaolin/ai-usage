// One service in one line, for the welcome page and for services the popup shrinks.
import { SERVICE_NAMES, isReadable } from "./services.js";
import { t } from "./i18n.js";

// `view`: what the build…View function of the service returned for the service.
export function serviceLine(service, view, lang = "zh-TW") {
  const line = {
    service,
    name: SERVICE_NAMES[service],
    ok: view.state === "ok" || view.state === "stale",
    text: "",
    action: view.message?.action ?? null,
    actionText: view.message?.actionText ?? "",
    shortActionText: view.message?.actionText ?? "",
    actionUrl: view.message?.actionUrl ?? null,
  };
  if (line.ok) {
    const w = view.windows[0];
    if (!w) return { ...line, text: view.status };
    return { ...line, text: w.tier === "none" ? w.resetRelative : `${w.label} ${w.countText ?? `${w.pctText}%`}` };
  }
  if (view.state === "login") return { ...line, text: t(lang, "notSignedIn"), shortActionText: t(lang, "signIn") };
  if (view.state === "missing" || view.state === "closed") return { ...line, text: t(lang, "pageNotOpen"), shortActionText: t(lang, "open") };
  if (view.state === "loading") return { ...line, text: view.status };
  return { ...line, text: view.message?.title ?? "" };
}

const POPUP_ORDER = ["claude", "gemini", "chatgpt", "muse", "grok"];

// The services the popup shows as one line each: ones the user does not seem to use, as long as
// another visible one works. A service that worked before and then got signed out keeps its card.
export function compactServices({ views, caches, layout }) {
  if (layout !== "stacked") return [];
  const visible = POPUP_ORDER.filter((service) => views[service].state !== "hidden");
  if (!visible.some((service) => isReadable(service, caches[service]))) return [];
  return visible.filter((service) => {
    const { state } = views[service];
    if (state === "login") return !caches[service]?.data;
    return state === "free" || state === "missing" || state === "closed";
  });
}
