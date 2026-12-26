import { getVersion, onBackButtonPress } from "@tauri-apps/api/app";
import {
  confirm,
  message as showMessage,
  save,
  type MessageDialogOptions,
} from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { openUrl as openInSystem } from "@tauri-apps/plugin-opener";
import { getDownloadPath } from "@/lib/downloadPath";
import { isMobile } from "@/lib/platform";

export { getConfig, setConfig } from "./config";
export { confirm, getVersion };

export async function openUrl(url: string): Promise<void> {
  await openInSystem(url);
}

export async function message(text: string, options?: MessageDialogOptions): Promise<void> {
  await showMessage(text, options);
}

/** Asks where to save a PDF, then writes it. `produce` is only called if the user goes on. */
export async function savePdf(fileName: string, produce: () => Promise<Blob>): Promise<void> {
  const filePath = await save({
    filters: [{ name: "PDF", extensions: ["pdf"] }],
    defaultPath: await getDownloadPath(fileName),
  });
  if (!filePath) return;
  const blob = await produce();
  await writeFile(filePath, new Uint8Array(await blob.arrayBuffer()));
}

/** Handles Android's back button. Returns how to stop. */
export function listenBackButton(onBack: () => void): () => void {
  if (!isMobile) return () => {};
  const listener = onBackButtonPress(onBack);
  listener.catch((e) => console.error("Failed to listen to back button:", e));
  return () => {
    listener.then((l) => l.unregister()).catch(() => {});
  };
}
