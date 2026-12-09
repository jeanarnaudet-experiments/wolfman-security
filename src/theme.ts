// Light/dark theme: follows the system unless the user picked one (toggle or Settings).

export type Theme = "light" | "dark";
export type ThemeChoice = Theme | "system";
const KEY = "ws-theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");

export function themeChoice(): ThemeChoice {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "dark" ? v : "system";
}

export function currentTheme(): Theme {
  return (document.documentElement.dataset.theme as Theme) ?? "light";
}

function apply(theme: Theme, animate: boolean) {
  const root = document.documentElement;
  if (animate) {
    root.classList.add("theme-anim");
    window.setTimeout(() => root.classList.remove("theme-anim"), 400);
  }
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

const resolved = (c: ThemeChoice): Theme => (c === "system" ? (media.matches ? "dark" : "light") : c);

let changed: () => void = () => {};

export function initTheme(onChange: () => void) {
  changed = onChange;
  apply(resolved(themeChoice()), false);
  media.addEventListener("change", () => {
    if (themeChoice() === "system") {
      apply(resolved("system"), true);
      changed();
    }
  });
}

export function setThemeChoice(c: ThemeChoice) {
  if (c === "system") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, c);
  apply(resolved(c), true);
  changed();
}

export function toggleTheme() {
  setThemeChoice(currentTheme() === "dark" ? "light" : "dark");
}
