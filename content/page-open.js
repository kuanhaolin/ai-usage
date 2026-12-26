// On muse.ai and grok.com pages, once that service was added: only tells the extension that a page has
// loaded, so it reads the usage right away instead of at the next refresh. Reads nothing itself.
chrome.runtime.sendMessage({ type: "page-open" }).catch(() => {});
