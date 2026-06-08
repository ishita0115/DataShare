// Remembers recently visited room codes (newest first) in localStorage so the
// home screen can offer one-click rejoin. Codes only — no content is stored.

const KEY = "ds-recent";
const MAX = 6;

export type Recent = { code: string; ts: number };

export function getRecent(): Recent[] {
  try {
    const arr = JSON.parse(localStorage.getItem(KEY) || "[]");
    if (Array.isArray(arr)) return arr.filter((r) => /^[0-9]{4}$/.test(r?.code)).slice(0, MAX);
  } catch { /* ignore */ }
  return [];
}

export function addRecent(code: string): void {
  if (!/^[0-9]{4}$/.test(code)) return;
  try {
    const list = getRecent().filter((r) => r.code !== code);
    list.unshift({ code, ts: Date.now() });
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch { /* ignore */ }
}
