import { Api, ApiFailure, type Fetch, type Token } from "./api";

const RETRY_DELAY = 2_000;
const ATTEMPTS = 5;

/** The address of a server from what the user typed, or `null` when it cannot be used. */
export function toServerUrl(text: string): string | null {
  const trimmed = text.trim();
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    const isSafe = url.protocol === "https:" || (url.protocol === "http:" && isLocal);
    return isSafe && !url.username && !url.password ? url.origin : null;
  } catch {
    return null;
  }
}

/** Shown in the list of the linked devices. */
export function guessDeviceName(): string {
  const agent = navigator.userAgent;
  if (/Android/i.test(agent)) return "Android";
  if (/iPhone|iPad/i.test(agent)) return "iOS";
  if (/Windows/i.test(agent)) return "Windows";
  if (/Macintosh/i.test(agent)) return "Mac";
  return "Linux";
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    setTimeout(resolve, ms);
  });
}

/** How the browser comes back to the app. */
export type LoginReturn = {
  /** What the server needs to know to send the browser back here. */
  returnTo: string;
  /** Waits for the browser, and returns the proof it brings for the login `id`. */
  wait: (id: string) => Promise<string>;
  stop: () => void;
};

type LinkRequest = { id: string; secret: string; url: string; code?: string };

/** Lets the user log in with their browser, which then comes back to the app. */
export async function login({
  fetch,
  serverUrl,
  deviceName,
  signal,
  listen,
  openUrl,
  wait = sleep,
}: {
  fetch: Fetch;
  serverUrl: string;
  deviceName: string;
  signal: AbortSignal;
  listen: () => Promise<LoginReturn>;
  openUrl: (url: string) => Promise<void>;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}): Promise<Token> {
  const api = new Api(serverUrl, null, fetch);
  const back = await listen();
  try {
    const link = await api.request<LinkRequest>("POST", "/api/link", {
      device_name: deviceName,
      return_to: back.returnTo,
    });
    if (!link.url?.startsWith(`${serverUrl}/`)) {
      throw new ApiFailure("server", "PUBLIC_URL differs from the address used");
    }
    // Servers before 1.0.9 want the user to compare a code
    if (link.code) throw new ApiFailure("outdated");
    signal.throwIfAborted();
    const aborted = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    // Listening first: the browser may come back at once
    const grant = back.wait(link.id);
    grant.catch(() => {});
    await openUrl(link.url);
    const proof = await Promise.race([grant, aborted]);
    for (let attempt = 1; ; attempt++) {
      try {
        return await api.request<Token>("POST", "/api/link/token", {
          id: link.id, secret: link.secret, grant: proof,
        });
      } catch (e) {
        // Phones may take a moment to give the network back to the app
        const isOffline = e instanceof ApiFailure && e.reason === "unreachable";
        if (!isOffline || attempt === ATTEMPTS) throw e;
        await wait(RETRY_DELAY, signal);
      }
    }
  } finally {
    back.stop();
  }
}
