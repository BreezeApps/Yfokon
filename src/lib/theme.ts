export type Theme = "light" | "dark" | "system";

export function toTheme(value: unknown): Theme {
  return value === "light" || value === "dark" ? value : "system";
}

export function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle(
    "dark",
    theme === "dark" ||
      (theme === "system" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches),
  );
}
