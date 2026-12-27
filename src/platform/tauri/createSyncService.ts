import { fetch } from "@tauri-apps/plugin-http";
import { openUrl } from "@tauri-apps/plugin-opener";
import { load } from "@tauri-apps/plugin-store";
import { type DatabaseService } from "@/lib/db/dbClass";
import { SyncService, type SavedLogin } from "@/lib/sync/syncService";
import { backupBeforeLink } from "./backup";
import { listenForLogin } from "./loginReturn";

const KEY = "syncLogin";

async function saveLogin(login: SavedLogin | null) {
  const config = await load("config.json");
  if (login) await config.set(KEY, login);
  else await config.delete(KEY);
  // The device would have to be linked again if the app stopped before the automatic save
  await config.save();
}

export function createSyncService(data: DatabaseService, onNews: () => void) {
  return new SyncService({
    data,
    fetch,
    openUrl,
    listen: listenForLogin,
    saveLogin,
    loadLogin: async () =>
      (await (await load("config.json")).get<SavedLogin>(KEY)) ?? null,
    backup: () => backupBeforeLink(data),
    onNews,
  });
}
