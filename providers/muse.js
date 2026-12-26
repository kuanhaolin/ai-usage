// Muse: muse.ai only answers requests from its own pages, so its weekly usage is read inside an open
// muse.ai tab, with the read-only request the site's own settings page makes. Nothing else on the
// page is read. Added by the user in settings or on the welcome page, which asks for the permission.

export const MUSE_URL = "https://muse.ai/";

const LOOK_AGAIN_MS = 3_600_000; // after a site change: how long until the action is looked for again

// Runs inside the tab (chrome.scripting.executeScript), so it can use nothing from outside itself.
// The site names its actions with an id that changes when it is updated: `known` is the last one that
// worked; without it, or once it stops working, the id is looked up in the site's own files.
// How it is found follows CodexBar (MIT, Copyright (c) 2026 Peter Steinberger).
// Returns { action, percentUsed, resetsAt, plan, planId, topup } or { error }.
export async function readMusePage(known) {
  const signal = AbortSignal.timeout(25_000);
  const isUsage = (value) => typeof value?.usage?.percentUsed === "number";
  const findUsage = (value, depth = 0) => {
    if (!value || typeof value !== "object" || depth > 12) return null;
    if (isUsage(value)) return value;
    for (const child of Object.values(value)) {
      const found = findUsage(child, depth + 1);
      if (found) return found;
    }
    return null;
  };
  // Returns the reading, an { error }, or null when this action is not (or no longer) the right one.
  const ask = async (action) => {
    const response = await fetch("/", {
      method: "POST",
      headers: { Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8", "Next-Action": action },
      body: JSON.stringify([{ includeAgreement: true }]),
      signal,
    });
    if (response.status === 401) return { error: "not_logged_in" };
    if (response.status === 429 || response.status >= 500) return { error: "network" };
    if (!response.ok) return null;
    // One value per line, each after an id: 1:{"success":true,"subscription":{…}}
    for (const line of (await response.text()).split("\n")) {
      const start = line.search(/[[{]/);
      if (start < 0 || !line.includes("percentUsed")) continue;
      try {
        const found = findUsage(JSON.parse(line.slice(start)));
        if (!found) continue;
        const topup = { balance: found.topupBalance ?? null, total: found.topupTotal ?? null, label: found.topupRowValueLabel ?? null };
        return { action, percentUsed: found.usage.percentUsed, resetsAt: found.usage.resetsAt ?? null, plan: found.tier?.name ?? null, planId: found.tier?.tierId ?? null, topup };
      } catch {
        // Not one whole JSON value.
      }
    }
    return null;
  };
  const filesIn = (text) => [...new Set((text.match(/static\/(?:immutable\/)?chunks\/[\w~.-]+\.js/g) ?? []).map((path) => `/_next/${path}`))];
  const findAction = async (html) => {
    const seen = new Set();
    let read = "";
    const search = async (files) => {
      const list = files.filter((file) => !seen.has(file));
      for (let i = 0; i < list.length; i += 8) {
        const batch = list.slice(i, i + 8);
        batch.forEach((file) => seen.add(file));
        const texts = await Promise.all(batch.map(async (file) => {
          const response = await fetch(file, { credentials: "omit", signal });
          return response.ok ? response.text() : "";
        }));
        const text = texts.join("\n");
        const id = /"([0-9a-f]{40,64})",[^"]{0,200}"fetchSubscriptionAction"/.exec(text)?.[1];
        if (id) return id;
        read += text;
      }
      return null;
    };
    const loaded = performance.getEntriesByType("resource").map((entry) => entry.name).join("\n");
    const id = await search(filesIn(`${html}\n${loaded}`).slice(0, 192));
    if (id) return id;
    // It can sit in the settings' own files, which the page only loads when settings are opened.
    const settings = /\.A\((\d+)\)\.then\(\(\{[^}]*Settings/.exec(read)?.[1];
    const loader = settings && new RegExp(`[,{\\[]${settings},\\w+=>\\{\\w+\\.v\\(\\w+=>Promise\\.all\\(\\[([^\\]]*)`).exec(read);
    return loader ? search(filesIn(loader[1]).slice(0, 32)) : null;
  };

  try {
    if (known) {
      const reading = await ask(known);
      if (reading) return reading;
    }
    const home = await fetch("/", { headers: { Accept: "text/html" }, cache: "no-store", signal });
    if (!home.ok) return { error: "network" };
    const html = await home.text();
    if (/"kind":"loggedOut"/.test(html.replace(/\\+"/g, '"'))) return { error: "not_logged_in" };
    const action = await findAction(html);
    if (!action || action === known) return { error: "unexpected_shape" };
    return (await ask(action)) ?? { error: "unexpected_shape" };
  } catch {
    return { error: "network" };
  }
}

function resetTime(value) {
  if (typeof value === "string") return Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
  if (!Number.isFinite(value) || value <= 0) return null;
  return value > 1e12 ? value : value * 1000; // seconds so far
}

// Tokens on top of the weekly limit (bought, or for inviting someone). Muse gives their value in
// millionths of a dollar and says how many are left only in words: "25% used (1.2B tokens left)".
function extraTokens({ balance, total, label } = {}) {
  if (!Number.isFinite(balance)) return null;
  const words = typeof label === "string" ? (/[(（]([^()（）]+)[)）]/.exec(label)?.[1] ?? label).trim() : "";
  return { balance: balance / 1e6, total: Number.isFinite(total) ? total / 1e6 : 0, text: words || null };
}

// The site names its plans in its own language ("Muse 免費版"); these ids don't change with it.
const MUSE_PLANS = { hatch_free: "Free", hatch_power: "Power", hatch_maximum: "Maximum" };

export function museDataFrom({ percentUsed, resetsAt, plan, planId, topup }, now) {
  return {
    service: "muse",
    plan: MUSE_PLANS[planId] ?? (plan ? plan.replace(/^Muse\s+/i, "") : null), // the card already says Muse
    windows: [{ id: "muse_weekly", label: "每週", usedPct: percentUsed, resetsAt: resetTime(resetsAt) }],
    extra: extraTokens(topup),
    fetchedAt: now,
  };
}

// Stores { data, lastError, tabOpen } as "muse", like Gemini, and the action as "museAction":
// { id, missedAt }, where missedAt is when no working one was found.
export function createMuseReader({ isAdded, findTabs, runInTab, load, save, now }) {
  const readNow = async (manual) => {
    if (!(await isAdded())) return;
    const [tabs, stored] = await Promise.all([findTabs(), load()]);
    const muse = { data: stored.muse?.data ?? null, lastError: stored.muse?.lastError ?? null, tabOpen: tabs.length > 0 };
    const { id = null, missedAt = null } = stored.museAction ?? {};
    const changes = { muse };
    // A tab Chrome put to sleep is left alone: its numbers get old and say so.
    const tab = tabs.find((t) => !t.discarded && !t.frozen);
    if (tab && (manual || missedAt == null || now() - missedAt >= LOOK_AGAIN_MS)) {
      const reading = (await runInTab(tab.id, id).catch(() => null)) ?? { error: "network" };
      if (reading.error) {
        muse.lastError = { kind: reading.error, message: "" };
        if (reading.error === "unexpected_shape") changes.museAction = { id: null, missedAt: now() };
      } else {
        Object.assign(muse, { data: museDataFrom(reading, now()), lastError: null });
        changes.museAction = { id: reading.action, missedAt: null };
      }
    }
    if (await isAdded()) await save(changes); // it may have been removed meanwhile
  };
  let inFlight = null;
  return ({ manual = false } = {}) => {
    inFlight ??= readNow(manual).finally(() => {
      inFlight = null;
    });
    return inFlight;
  };
}
