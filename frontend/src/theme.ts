// Tiny theme manager. The initial attribute is set by the inline script in
// index.html (no flash); this keeps it in sync and persists user choices.

export type Theme = "light" | "dark";

export function getTheme(): Theme {
  const t = document.documentElement.getAttribute("data-theme");
  return t === "light" ? "light" : "dark";
}

export function setTheme(t: Theme): void {
  document.documentElement.setAttribute("data-theme", t);
  try { localStorage.setItem("ds-theme", t); } catch { /* ignore */ }
}

export function toggleTheme(): Theme {
  const next: Theme = getTheme() === "dark" ? "light" : "dark";
  setTheme(next);
  return next;
}
