// Grok provider: reads the weekly usage of a paid plan, or how many questions a free account has left,
// from grok.com, with the addresses its own website uses. These are internal, not a public API. Field numbers are from the definitions in
// grok.com's scripts (grok_build_billing.proto). Only asked once the user has added Grok.
// Checked with a real paid account on 2026-12-26, before anything was used: 0% leaves out the percentage.
import { classifyResponse } from "./claude-http.js";
import { QuotaError } from "../lib/errors.js";
import { periodLabel } from "../lib/i18n.js";

export const GROK_URL = "https://grok.com/";

// Asks for the subscriptions (is there a paid plan?) and the usage. Both only read.
// Also run inside a grok.com tab (chrome.scripting.executeScript), so it can use nothing from
// outside itself and returns only plain values. Never throws.
export async function requestGrok() {
  const signal = AbortSignal.timeout(15_000);
  const ask = async (path, options = {}) => {
    try {
      const response = await fetch(`https://grok.com${path}`, { credentials: "include", cache: "no-store", signal, ...options });
      return {
        status: response.status,
        type: response.headers.get("content-type") ?? "",
        grpcStatus: response.headers.get("grpc-status"),
        bytes: [...new Uint8Array(await response.arrayBuffer())],
      };
    } catch {
      return { status: 0, type: "", grpcStatus: null, bytes: [] };
    }
  };
  const [subscriptions, credits] = await Promise.all([
    ask("/rest/subscriptions"),
    ask("/grok_api_v2.GrokBuildBilling/GetGrokCreditsConfig", {
      method: "POST",
      headers: { "Content-Type": "application/grpc-web+proto", "X-Grpc-Web": "1" },
      body: new Uint8Array([0, 0, 0, 0, 2, 8, 0]), // exclude_legacy_monthly_usage: false
    }),
  ]);
  return { subscriptions, credits };
}

// How many questions a free account has left in each mode. Only runs inside a grok.com tab: the
// extension's own requests for this are turned away. Like requestGrok, it can use nothing from outside
// itself and never throws.
export async function requestGrokLimits() {
  const signal = AbortSignal.timeout(15_000);
  const ask = async (modelName) => {
    const answer = { status: 0, type: "", left: null, total: null, seconds: null, wait: null };
    try {
      const response = await fetch("https://grok.com/rest/rate-limits", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ modelName }),
      });
      answer.status = response.status;
      answer.type = response.headers.get("content-type") ?? "";
      const body = await response.json();
      const number = (value) => (Number.isFinite(value) ? value : null);
      answer.left = number(body.remainingQueries);
      answer.total = number(body.totalQueries);
      answer.seconds = number(body.windowSizeSeconds);
      answer.wait = number(body.waitTimeSeconds);
    } catch {
      // Not JSON, or no answer: what is known so far says why.
    }
    return answer;
  };
  const [fast, auto, expert] = await Promise.all(["fast", "auto", "expert"].map(ask));
  return { fast, auto, expert };
}

const broken = () => new QuotaError("unexpected_shape", "unreadable Grok usage");

// Protobuf: { field number: first value }, a number or the bytes of a nested message.
function decode(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fields = {};
  let at = 0;
  const varint = () => {
    for (let n = 0, scale = 1; ; scale *= 128) {
      if (at >= bytes.length) throw broken();
      const byte = bytes[at++];
      n += (byte % 128) * scale;
      if (byte < 128) return n;
    }
  };
  while (at < bytes.length) {
    const key = varint();
    const wire = key % 8;
    let value = null;
    if (wire === 0) value = varint();
    else {
      const length = { 1: 8, 5: 4 }[wire] ?? (wire === 2 ? varint() : NaN);
      if (!(at + length <= bytes.length)) throw broken();
      if (wire === 5) value = view.getFloat32(at, true);
      if (wire === 2) value = bytes.subarray(at, at + length);
      at += length;
    }
    fields[Math.floor(key / 8)] ??= value;
  }
  return fields;
}
const nested = (value) => (value instanceof Uint8Array ? decode(value) : {});
// An amount of money, a prod_charger.Cent: US cents, left out at 0; grok.com shows less than 0 as 0.
const dollarsOf = (value) => {
  const cents = nested(value)[1] ?? 0;
  return cents < 2 ** 63 ? cents / 100 : 0;
};
// "Monthly spend limit" on grok.com's usage page: 14 is newer than the definitions, and was found by
// comparing a real answer with the page. 2: the limit, 3: spent so far, 4: when it starts over.
function spendLimit(value) {
  if (value === undefined) return { spentThisMonth: null, monthlyLimit: null };
  const { 2: limit, 3: spent } = nested(value);
  return { spentThisMonth: dollarsOf(spent), monthlyLimit: limit === undefined ? null : dollarsOf(limit) };
}
const timeOf = (value) => (nested(value)[1] > 0 ? nested(value)[1] * 1000 : null);

// gRPC-web: frames of [flag, length (4 bytes), content]; the one with flag 0x80 holds the status.
function readFrames(raw) {
  const bytes = Uint8Array.from(raw);
  let message = null;
  let status = null;
  for (let at = 0; at + 5 <= bytes.length; ) {
    const end = at + 5 + new DataView(bytes.buffer).getUint32(at + 1);
    if (end > bytes.length) break;
    const content = bytes.subarray(at + 5, end);
    if (bytes[at] < 0x80) message ??= content;
    else status = /grpc-status:\s*(\d+)/i.exec(new TextDecoder().decode(content))?.[1] ?? null;
    at = end;
  }
  return { message, status };
}

const kindOf = ({ status, type }) => classifyResponse({ status, contentType: type, networkError: status === 0 });

// The active paid subscriptions, none for a free account; null when it can't be told.
function activeSubscriptions({ bytes }) {
  try {
    const { subscriptions } = JSON.parse(new TextDecoder().decode(Uint8Array.from(bytes)));
    return Array.isArray(subscriptions) ? subscriptions.filter((s) => s?.status === "SUBSCRIPTION_STATUS_ACTIVE") : null;
  } catch {
    return null;
  }
}

// What Grok calls its plans in code and what it sells them as, highest first. From xAI's own Grok Build
// (github.com/xai-org/grok-build) and grok.com's scripts, where SuperGrokPro is "Heavy".
const PLANS = {
  supergrokpro: "SuperGrok Heavy",
  supergrokheavy: "SuperGrok Heavy",
  supergrokplus: "SuperGrok Plus",
  xpremiumplus: "X Premium+",
  grokpro: "SuperGrok",
  supergrok: "SuperGrok",
  supergroklite: "SuperGrok Lite",
  xpremium: "X Premium",
  xbasic: "X Basic",
};
const PLAN_ORDER = Object.values(PLANS);

// "SUBSCRIPTION_TIER_GROK_PRO", "GrokPro" or "grok_pro" → "SuperGrok". A plan that isn't known, such
// as a newer one, is shown by the site's own word for it.
function planName(tier) {
  if (typeof tier !== "string") return null;
  const code = tier.replace(/^SUBSCRIPTION_TIER_/, "");
  const known = PLANS[code.replace(/[^a-z]/gi, "").toLowerCase()];
  if (known) return known;
  if (/^(INVALID|UNSPECIFIED|UNKNOWN|)$/i.test(code)) return null;
  return code.includes("_") ? code.toLowerCase().replace(/_/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase()) : code;
}

// Since then only The X Subscription is sold: Plus, Premium, Super and Ultra. Its Premium still has
// SuperGrok's code (seen on a paid account in December 2026). The codes of the others aren't known.
const X_SUBSCRIPTION_SINCE = Date.UTC(2026, 9, 12);

function bestPlan(subscriptions) {
  const plans = (subscriptions ?? []).map(({ tier, createTime }) => ({ name: planName(tier), since: Date.parse(createTime) })).filter((p) => p.name);
  const [best] = plans.sort((a, b) => PLAN_ORDER.indexOf(a.name) - PLAN_ORDER.indexOf(b.name)); // not known: probably new, so first
  if (!best) return null;
  return best.name === "SuperGrok" && best.since >= X_SUBSCRIPTION_SINCE ? "Premium" : best.name;
}

// Returns { kind } when it failed, otherwise { usedPct (null if left out), start, end, current, money }.
function readCredits(credits) {
  if (credits.status !== 200) return { kind: kindOf(credits) };
  const { message, status } = readFrames(credits.bytes);
  const code = Number(credits.grpcStatus ?? status ?? 0);
  if (code === 16) return { kind: "not_logged_in" };
  if ([4, 8, 13, 14].includes(code)) return { kind: "network" }; // too slow, too many requests, their fault, down
  if (code !== 0 || !message) return { kind: "unexpected_shape" };
  try {
    const config = nested(decode(message)[1]);
    const period = nested(config[8]);
    if (config[1] !== undefined && !Number.isFinite(config[1])) throw broken();
    return { usedPct: config[1] ?? null, start: timeOf(period[2]), end: timeOf(period[3]) ?? timeOf(config[5]), current: timeOf(period[3]), money: { balance: dollarsOf(config[12]), ...spendLimit(config[14]) } };
  } catch {
    return { kind: "unexpected_shape" };
  }
}

export function parseGrok({ subscriptions, credits }, now) {
  const planKind = kindOf(subscriptions);
  const active = planKind ? null : activeSubscriptions(subscriptions);
  const paid = active && active.length > 0; // null when it can't be told
  const usage = readCredits(credits);
  // At 0% the percentage is left out, which looks the same as "no such thing" on a free account.
  const usedPct = usage.usedPct ?? (paid && usage.current > now ? 0 : null);
  if (usedPct != null) {
    const { start, end } = usage;
    const windowSeconds = start != null && end > start ? Math.round((end - start) / 3_600_000) * 3600 : null;
    const label = periodLabel(windowSeconds, "zh-TW") ?? "每週";
    const windows = [{ id: "grok_weekly", label, usedPct: Math.max(0, usedPct), resetsAt: end, windowSeconds }];
    return { service: "grok", plan: bestPlan(active), windows, credits: usage.money, fetchedAt: now };
  }
  if (paid === false) return { service: "grok", plan: "Free", windows: [], fetchedAt: now };
  if (planKind === "not_logged_in") throw new QuotaError("not_logged_in", "no grok.com session");
  // Signed in, but turned away for the usage.
  if (usage.kind === "not_logged_in") throw new QuotaError("blocked", "grok.com refused the usage request");
  throw new QuotaError(usage.kind ?? planKind ?? "unexpected_shape", `subscriptions ${subscriptions.status}, usage ${credits.status}`);
}

const MODES = { fast: "Fast", auto: "Auto", expert: "Expert" }; // as grok.com calls them, in every language

// `answers`: what requestGrokLimits returned. A mode that can't be read is left out, unless none can.
export function parseGrokLimits(answers, now) {
  const windows = Object.entries(MODES).flatMap(([mode, label]) => {
    const { left, total, seconds, wait } = answers[mode];
    if (left == null || !(total > 0)) return [];
    const usedPct = Math.min(100, Math.max(0, ((total - left) / total) * 100));
    // Only once they are used up does grok.com say how long to wait.
    const resetsAt = left <= 0 && wait > 0 ? now + wait * 1000 : null;
    return [{ id: `grok_${mode}`, label, usedPct, resetsAt, left: Math.max(0, left), total, perSeconds: seconds }];
  });
  if (windows.length) return windows;
  const { status, type } = answers.fast;
  const kind = classifyResponse({ status, contentType: type, networkError: status === 0 });
  throw new QuotaError(kind ?? "unexpected_shape", `rate limits ${status}`);
}

// `requestInTab`: the same request from inside an open grok.com tab, or null if there is none. Only
// used when grok.com turns away the extension's own. `limitsInTab`: requestGrokLimits in such a tab, or
// null; only used for a free account, which has no windows without it.
export async function fetchGrokQuota({ request = requestGrok, requestInTab, limitsInTab, now = Date.now }) {
  const data = await fetchPlan({ request, requestInTab, now });
  if (data.plan !== "Free") return data;
  const limits = await limitsInTab();
  return limits ? { ...data, windows: parseGrokLimits(limits, now()) } : data;
}

async function fetchPlan({ request, requestInTab, now }) {
  try {
    return parseGrok(await request(), now());
  } catch (err) {
    if (err.kind !== "not_logged_in" && err.kind !== "blocked") throw err;
    const answer = await requestInTab();
    if (!answer) throw err;
    return parseGrok(answer, now());
  }
}
