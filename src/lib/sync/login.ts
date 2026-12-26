import { Api, ApiFailure, type Fetch, type Token } from "./api";

const POLL_DELAY = 2_000;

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

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    setTimeout(resolve, ms);
  });
}

type LinkRequest = { id: string; secret: string; code: string; url: string };

/** Lets the user log in with their browser, and waits for them to confirm the code there. */
export async function login({
  fetch,
  serverUrl,
  deviceName,
  signal,
  onCode,
  openUrl,
  wait = sleep,
}: {
  fetch: Fetch;
  serverUrl: string;
  deviceName: string;
  signal: AbortSignal;
  onCode: (code: string) => void;
  openUrl: (url: string) => Promise<void>;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}): Promise<Token> {
  const api = new Api(serverUrl, null, fetch);
  const link = await api.request<LinkRequest>("POST", "/api/link", {
    device_name: deviceName,
  });
  if (!link.url?.startsWith(`${serverUrl}/`)) {
    throw new ApiFailure("server", "PUBLIC_URL differs from the address used");
  }
  onCode(link.code);
  await openUrl(link.url);
  while (true) {
    signal.throwIfAborted();
    await wait(POLL_DELAY, signal);
    try {
      const answer = await api.request<Token | { status: "pending" }>(
        "POST",
        "/api/link/token",
        { id: link.id, secret: link.secret },
      );
      if ("token" in answer) return answer;
    } catch (e) {
      // Phones often cut the network of an app while the browser is in front
      if (!(e instanceof ApiFailure) || e.reason !== "unreachable") throw e;
    }
  }
}
