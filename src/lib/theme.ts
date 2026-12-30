export type ThemeChoice = "light" | "dark" | "system";

const KEY = "mr-theme";

export function getThemeChoice(): ThemeChoice {
  try {
    const value = localStorage.getItem(KEY);
    if (value === "light" || value === "dark" || value === "system") return value;
  } catch {
    // private mode
  }
  return "system";
}

export function prefersDark(choice: ThemeChoice = getThemeChoice()): boolean {
  if (choice === "dark") return true;
  if (choice === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function applyTheme(choice: ThemeChoice = getThemeChoice()) {
  const dark = prefersDark(choice);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  if (dark) root.setAttribute("data-theme", "dark");
  else root.removeAttribute("data-theme");
  root.removeAttribute("data-accent");
  root.style.colorScheme = dark ? "dark" : "light";
}

export function setThemeChoice(choice: ThemeChoice) {
  localStorage.setItem(KEY, choice);
  applyTheme(choice);
}
