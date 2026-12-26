// On macOS Chrome keeps running with no window open, and then chrome.tabs.create fails with
// "No current window": open a window instead, so clicking a notification always leads somewhere.
export async function openTab(options, { tabs, windows } = chrome) {
  try {
    await tabs.create(options);
  } catch {
    await windows.create({ url: options.url });
  }
}
