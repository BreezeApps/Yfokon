import { invoke } from "@tauri-apps/api/core";
import { onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { isMobile } from "@/lib/platform";
import { type LoginReturn } from "@/lib/sync/login";

/** On a computer, the browser comes back through a local address. */
async function listenOnComputer(): Promise<LoginReturn> {
  return {
    returnTo: String(await invoke<number>("listen_for_login")),
    wait: (id) => invoke<string>("wait_for_login", { id }),
    stop: () => {
      invoke("stop_waiting_for_login").catch(() => {});
    },
  };
}

/** The grant of the login `id`, from yfokon://login?id=...&grant=... */
export function readGrant(url: string, id: string): string | null {
  const [address, query] = url.split("?");
  if (!/^yfokon:\/\/login\/?$/.test(address)) return null;
  const params = new URLSearchParams(query);
  return params.get("id") === id ? params.get("grant") : null;
}

/** On a phone, the browser opens an address that belongs to the app. */
async function listenOnPhone(): Promise<LoginReturn> {
  const received: string[] = [];
  let check = () => {};
  const unlisten = await onOpenUrl((urls) => {
    received.push(...urls);
    check();
  });
  return {
    returnTo: "app",
    wait: (id) =>
      new Promise((resolve) => {
        check = () => {
          const grant = received.map((url) => readGrant(url, id)).find((found) => found);
          if (grant) resolve(grant);
        };
        check();
      }),
    stop: unlisten,
  };
}

export const listenForLogin = () => (isMobile ? listenOnPhone() : listenOnComputer());
