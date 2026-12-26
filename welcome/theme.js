// Light or dark like the browser, also when that changes while the page is open. The popup's own ☀/☾ setting
// doesn't count here. A plain script in <head>, so the page is never drawn in the wrong colours first.
const dark = matchMedia("(prefers-color-scheme: dark)");
const applyTheme = () => {
  document.documentElement.dataset.theme = dark.matches ? "dark" : "light";
};
dark.addEventListener("change", applyTheme);
applyTheme();
