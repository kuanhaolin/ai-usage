// ChatGPT provider: reads the Codex usage limits from chatgpt.com and returns QuotaData.
// Same endpoints as the open-source Codex client: an access token from the session, then
// /backend-api/wham/usage. These are internal endpoints, not a public API.
// The access token lives only for one refresh: never stored, logged or put into an error message.
// Only GET requests: nothing here redeems a usage-limit reset.
import { classifyResponse } from "./claude-http.js";
import { QuotaError } from "../lib/errors.js";
import { periodLabel } from "../lib/i18n.js";

export const CHATGPT_ORIGIN = "https://chatgpt.com";
const SESSION_PATH = "/api/auth/session";
const USAGE_PATH = "/backend-api/wham/usage";
const RESET_CREDITS_PATH = "/backend-api/wham/rate-limit-reset-credits";
const TIMEOUT_MS = 15_000; // a stuck chatgpt.com must not hold up the refresh (Claude's badge waits for it)
const PLANS = { free: "Free", plus: "Plus", pro: "Pro", team: "Team", business: "Business", enterprise: "Enterprise" };

async function chatgptGet(path, { fetchImpl, token, accountId }) {
  const headers = { accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (accountId) headers["ChatGPT-Account-Id"] = accountId;
  try {
    const res = await fetchImpl(CHATGPT_ORIGIN + path, {
      credentials: "include",
      cache: "no-store",
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const contentType = res.headers.get("content-type") ?? "";
    const body = await res.text();
    let json = null;
    if (contentType.includes("application/json")) {
      try {
        json = JSON.parse(body);
      } catch {
        // Declared JSON but is not: classified below by its status and content type.
      }
    }
    return { status: res.status, contentType, json, networkError: null };
  } catch (err) {
    return { status: 0, contentType: "", json: null, networkError: String(err) };
  }
}

async function getJson(path, options) {
  const res = await chatgptGet(path, options);
  const kind = classifyResponse(res);
  if (kind) throw new QuotaError(kind, `GET ${path} → ${res.status || "network error"}`);
  return res.json;
}

const nonEmptyString = (v) => (typeof v === "string" && v !== "" ? v : null);

export function parseSession(json) {
  const accessToken = nonEmptyString(json?.accessToken);
  if (!accessToken) throw new QuotaError("not_logged_in", "no ChatGPT session");
  return { accessToken, accountId: nonEmptyString(json.account?.id) };
}

// primary_window → chatgpt_primary, secondary_window → chatgpt_secondary; named by their length.
export function parseWindows(rateLimit) {
  const windows = [];
  for (const [key, id, fallback] of [
    ["primary_window", "chatgpt_primary", "5 小時"],
    ["secondary_window", "chatgpt_secondary", "每週"],
  ]) {
    const w = rateLimit?.[key];
    if (!w || !Number.isFinite(w.used_percent)) continue;
    const seconds = Number.isFinite(w.limit_window_seconds) ? w.limit_window_seconds : null;
    windows.push({
      id,
      label: periodLabel(seconds, "zh-TW") ?? fallback,
      usedPct: w.used_percent,
      resetsAt: Number.isFinite(w.reset_at) && w.reset_at > 0 ? w.reset_at * 1000 : null,
      windowSeconds: seconds,
    });
  }
  return windows;
}

// Codex credits are counted in credits, not dollars. The balance may come as a number or a string.
// An account without credits sends no balance and has_credits: false, which means 0.
export function parseCredits(json) {
  if (!json || typeof json !== "object") return null;
  const raw = json.balance;
  const numeric = typeof raw === "number" || (typeof raw === "string" && /^\d+(\.\d+)?$/.test(raw.trim()));
  const balance = numeric && Number(raw) >= 0 ? Number(raw) : json.has_credits === false ? 0 : null;
  return { balance, unlimited: json.unlimited === true };
}

const count = (v) => (Number.isSafeInteger(v?.available_count) && v.available_count >= 0 ? v.available_count : null);

// `summary` is usage.rate_limit_reset_credits, `details` the reset-credits endpoint (null if it failed).
// available_count is the count to trust, not the length of the list (the server may shorten it).
export function parseResets(summary, details, now) {
  const available = count(details) ?? count(summary);
  if (available == null) return null;
  const list = (details ?? summary)?.credits;
  // Only resets still marked available count (a used one may keep its expiry date).
  const expiries = (Array.isArray(list) ? list : [])
    .filter((c) => c?.status == null || c.status === "available")
    .map((c) => (typeof c?.expires_at === "string" ? Date.parse(c.expires_at) : NaN))
    .filter((t) => Number.isFinite(t) && t > now);
  return { available, nextExpiresAt: expiries.length ? Math.min(...expiries) : null };
}

export function planLabel(planType) {
  if (typeof planType !== "string") return null;
  return PLANS[planType] ?? planType;
}

export async function fetchChatGPTQuota({ fetchImpl = (...args) => fetch(...args), now = Date.now } = {}) {
  const { accessToken, accountId } = parseSession(await getJson(SESSION_PATH, { fetchImpl }));
  const auth = { fetchImpl, token: accessToken, accountId };
  const usage = await getJson(USAGE_PATH, auth);
  const usageAccount = nonEmptyString(usage?.account_id);
  if (usageAccount && accountId && usageAccount !== accountId) {
    throw new QuotaError("account_mismatch", "usage is for a different ChatGPT account");
  }
  const windows = parseWindows(usage?.rate_limit);
  if (windows.length === 0) throw new QuotaError("unexpected_shape", "usage has no limit windows");
  // The reset details are extra: if they fail, the count in /usage is still shown.
  const details = await getJson(RESET_CREDITS_PATH, auth).catch(() => null);
  const fetchedAt = now();
  return {
    service: "chatgpt",
    plan: planLabel(usage.plan_type),
    windows,
    credits: parseCredits(usage.credits),
    resets: parseResets(usage.rate_limit_reset_credits, details, fetchedAt),
    fetchedAt,
  };
}
