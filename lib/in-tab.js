// Runs `func` inside a tab and returns its result, or null when the tab gives none within `ms`: a
// page that hangs, or that Chrome has put to sleep, would otherwise be waited for forever, and every
// later refresh with it.
export async function runInTab({ executeScript, tabId, func, args = [], ms }) {
  let timer;
  const tooLate = new Promise((resolve) => {
    timer = setTimeout(resolve, ms, null);
  });
  const answer = executeScript({ target: { tabId }, func, args, injectImmediately: true }).then(
    ([frame]) => frame?.result ?? null,
    () => null, // closed or gone elsewhere meanwhile
  );
  try {
    return await Promise.race([answer, tooLate]);
  } finally {
    clearTimeout(timer);
  }
}
