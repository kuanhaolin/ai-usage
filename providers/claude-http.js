// Low-level requests to claude.ai with the user's own login cookies.

export const CLAUDE_ORIGIN = "https://claude.ai";

export async function claudeGet(path, { fetchImpl = (...args) => fetch(...args) } = {}) {
  try {
    const res = await fetchImpl(CLAUDE_ORIGIN + path, {
      credentials: "include",
      cache: "no-store",
      headers: { accept: "application/json" },
    });
    const contentType = res.headers.get("content-type") ?? "";
    const body = await res.text();
    if (contentType.includes("application/json")) {
      try {
        return { status: res.status, contentType, json: JSON.parse(body), text: null, networkError: null };
      } catch {
        // Declared JSON but is not: keep the raw text so it can be inspected.
      }
    }
    return { status: res.status, contentType, json: null, text: body, networkError: null };
  } catch (err) {
    return { status: 0, contentType: "", json: null, text: null, networkError: String(err) };
  }
}

export function classifyResponse({ status, contentType, networkError }) {
  if (networkError) return "network";
  const isJson = (contentType ?? "").includes("application/json");
  if (status >= 200 && status < 300) return isJson ? null : "unexpected_shape";
  if (status === 401) return "not_logged_in";
  if (status === 403) return isJson ? "not_logged_in" : "blocked";
  if (status === 429 || status >= 500) return "network";
  return "unexpected_shape";
}
