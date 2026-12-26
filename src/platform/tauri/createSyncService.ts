import { appConfigDir, join } from "@tauri-apps/api/path";
import { fetch } from "@tauri-apps/plugin-http";
import { openUrl } from "@tauri-apps/plugin-opener";
import { load } from "@tauri-apps/plugin-store";
import { type DatabaseService } from "@/lib/db/dbClass";
import { SyncService, type SavedLogin } from "@/lib/sync/syncService";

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
    saveLogin,
    loadLogin: async () =>
      (await (await load("config.json")).get<SavedLogin>(KEY)) ?? null,
    backup: async () => {
      const date = new Date().toISOString().slice(0, 19).replace(/\D/g, "-");
      const path = await join(
        await appConfigDir(),
        `Yfokon_avant_synchro_${date}.yfdb`,
      );
      await data.copyTo(path);
      return path;
    },
    onNews,
  });
}
