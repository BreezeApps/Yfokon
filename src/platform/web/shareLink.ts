const KEY = "shareToken";

export function readShareToken(hash: string): string | null {
  return /^#share=([0-9a-f]{64})$/.exec(hash)?.[1] ?? null;
}

export function currentShareToken(): string | null {
  const token = readShareToken(window.location.hash);
  if (token) sessionStorage.setItem(KEY, token);
  return token ?? sessionStorage.getItem(KEY);
}

export function forgetShareToken() {
  sessionStorage.removeItem(KEY);
  if (readShareToken(window.location.hash)) {
    window.history.replaceState(null, "", window.location.pathname);
  }
}
