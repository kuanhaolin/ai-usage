// Claude provider: reads the user's subscription usage from claude.ai and returns QuotaData.
// Field mapping verified against real responses.
import { claudeGet, classifyResponse } from "./claude-http.js";
import { QuotaError } from "../lib/errors.js";

const PLAN_CAPABILITIES = { claude_pro: "Pro", claude_max: "Max", claude_ultra: "Ultra" };
const MODELS = ["opus", "sonnet", "haiku", "fable"];
const BASE_WINDOWS = { five_hour: "5 小時", seven_day: "每週" };

const isPersonalChatOrg = (org) =>
  Array.isArray(org?.capabilities) &&
  org.capabilities.includes("chat") &&
  org.capabilities.some((c) => c in PLAN_CAPABILITIES);

export function pickOrg(orgs, cookieUuid) {
  if (!Array.isArray(orgs)) throw new QuotaError("unexpected_shape", "organizations is not a list");
  if (cookieUuid && orgs.some((o) => o?.uuid === cookieUuid)) return cookieUuid;
  const candidates = orgs.filter(isPersonalChatOrg);
  if (candidates.length === 1) return candidates[0].uuid;
  if (candidates.length === 0) throw new QuotaError("no_org", "no organization with a Claude subscription");
  throw new QuotaError("org_ambiguous", `${candidates.length} organizations with a Claude subscription`);
}

export function planFromOrg(org) {
  const cap = (org?.capabilities ?? []).find((c) => c in PLAN_CAPABILITIES);
  return cap ? PLAN_CAPABILITIES[cap] : null;
}

function windowLabel(id) {
  if (id in BASE_WINDOWS) return BASE_WINDOWS[id];
  const model = id.slice("seven_day_".length);
  return MODELS.includes(model) ? `每週（${model[0].toUpperCase()}${model.slice(1)}）` : null;
}

// `allowEmpty`: a free account has no limits at all, which is not an error.
export function parseUsage(json, { allowEmpty = false } = {}) {
  if (!json || typeof json !== "object") throw new QuotaError("unexpected_shape", "usage is not an object");
  const windows = Object.entries(json)
    .filter(([id, w]) => windowLabel(id) && typeof w?.utilization === "number")
    .map(([id, w]) => ({
      id,
      label: windowLabel(id),
      usedPct: w.utilization,
      resetsAt: w.resets_at ? Date.parse(w.resets_at) : null,
    }));
  if (windows.length === 0 && !allowEmpty) throw new QuotaError("unexpected_shape", "usage has no limit windows");
  const rank = (id) => (id === "five_hour" ? 0 : id === "seven_day" ? 1 : 2);
  return windows.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
}

// Money objects look like { amount_minor: 1240, currency: "USD", exponent: 2 }.
function money(m) {
  if (typeof m === "number") return m;
  if (m && typeof m.amount_minor === "number") return m.amount_minor / 10 ** (m.exponent ?? 2);
  return null;
}

// "On" means the user switched credits on. claude.ai reports spend.enabled=false with a
// disabled_reason (e.g. "out_of_credits") when they are on but cannot pay right now.
export function parseCredits(json) {
  const spend = json?.spend;
  if (!spend || typeof spend !== "object") return null;
  const userOff = json.extra_usage?.user_disabled === true;
  const enabled = !userOff && (spend.enabled === true || spend.disabled_reason != null);
  const outOfCredits = spend.disabled_reason === "out_of_credits";
  // Monthly spend limit: spend.limit when credits are on; cap / extra_usage carry it in other states.
  const extraLimit = json.extra_usage?.monthly_limit;
  const monthlyLimit =
    money(spend.limit) ??
    money(spend.cap?.money) ??
    money(spend.cap?.credits) ??
    (typeof extraLimit === "number" ? extraLimit / 10 ** (json.extra_usage.decimal_places ?? 2) : null);
  return {
    enabled,
    balance: money(spend.balance) ?? (outOfCredits ? 0 : null),
    spentThisMonth: money(spend.used),
    monthlyLimit,
    unlimited: enabled && monthlyLimit == null,
    currency: spend.used?.currency ?? spend.balance?.currency ?? "USD",
  };
}

// Saved usage-limit resets (「上限重設」) live under `cedar_ember` in /usage?cedar_ember=1.
export function parseResets(json, now) {
  const ce = json?.cedar_ember;
  if (!ce || typeof ce !== "object") return null;
  const grants = Array.isArray(ce.grants) ? ce.grants : [];
  // Count only resets the user can use right now: some left, not paused, not marked unusable,
  // already started and not yet expired. Missing fields do not exclude a grant.
  const live = grants.filter(
    (g) =>
      (g?.resets_left ?? 0) > 0 &&
      g.paused !== true &&
      g.usable_now !== false &&
      (g.starts_at == null || Date.parse(g.starts_at) <= now) &&
      (g.ends_at == null || Date.parse(g.ends_at) > now),
  );
  const ends = live.map((g) => Date.parse(g.ends_at)).filter(Number.isFinite);
  return {
    available: live.reduce((sum, g) => sum + g.resets_left, 0),
    nextExpiresAt: ends.length ? Math.min(...ends) : null,
  };
}

// Prepaid usage-credit balance from /prepaid/credits.
export function parseBalance(json) {
  return money(json?.balance?.money) ?? money(json?.balance?.credits) ?? null;
}

async function getJson(path, fetchImpl) {
  const res = await claudeGet(path, { fetchImpl });
  const kind = classifyResponse(res);
  if (kind) throw new QuotaError(kind, `GET ${path} → ${res.status || res.networkError}`);
  return res.json;
}

export async function fetchClaudeQuota({ fetchImpl = (...args) => fetch(...args), getCookie, now = Date.now }) {
  let cookieUuid = null;
  try {
    cookieUuid = await getCookie();
  } catch {
    // No cookie access: fall back to the organization list.
  }
  const orgs = await getJson("/api/organizations", fetchImpl);
  const orgUuid = pickOrg(orgs, cookieUuid);
  const base = `/api/organizations/${orgUuid}`;
  const usage = await getJson(`${base}/usage`, fetchImpl);
  const plan = planFromOrg(orgs.find((o) => o.uuid === orgUuid));
  // No paid plan and no limits: a free account. Nothing else to read for it.
  const windows = parseUsage(usage, { allowEmpty: plan == null });
  if (windows.length === 0) {
    return { service: "claude", plan: "Free", windows: [], credits: null, resets: null, fetchedAt: now() };
  }
  // Extras: if these fail, their sections show 讀不到 instead of failing the whole refresh.
  const optional = (path) => getJson(path, fetchImpl).catch(() => null);
  const [resetsJson, prepaidJson] = await Promise.all([
    optional(`${base}/usage?cedar_ember=1&skip_spend=1`),
    optional(`${base}/prepaid/credits`),
  ]);
  const fetchedAt = now();
  const credits = parseCredits(usage);
  const balance = parseBalance(prepaidJson);
  if (credits && balance != null) credits.balance = balance;
  return {
    service: "claude",
    plan,
    windows,
    credits,
    resets: parseResets(resetsJson, fetchedAt),
    fetchedAt,
  };
}
