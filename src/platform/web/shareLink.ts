const KEY = "shareToken";

/** The token of a link such as https://server/#share=<token>. */
export function readShareToken(hash: string): string | null {
  return /^#share=([0-9a-f]{64})$/.exec(hash)?.[1] ?? null;
}

/** The link being opened. It is remembered during the login, which leaves the page. */
export function currentShareToken(): string | null {
  const token = readShareToken(window.location.hash);
  if (token) sessionStorage.setItem(KEY, token);
  return token ?? sessionStorage.getItem(KEY);
}

export function forgetShareToken() {
  sessionStorage.removeItem(KEY);
  // Without this, reloading the page would open the link again
  if (readShareToken(window.location.hash)) {
    window.history.replaceState(null, "", window.location.pathname);
  }
}
