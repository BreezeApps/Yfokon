import { appConfigDir, join } from "@tauri-apps/api/path";
import { exists } from "@tauri-apps/plugin-fs";
import { type DatabaseService } from "@/lib/db/dbClass";
import { isMobile } from "@/lib/platform";

export async function backupBeforeLink(data: DatabaseService): Promise<string | null> {
  if (isMobile) {
    const saved = await data.createBackup();
    if (saved === false) throw new Error("The copy could not be written");
    return saved ? "" : null;
  }
  const folder = await appConfigDir();
  const date = new Date().toISOString().slice(0, 19).replace(/\D/g, "-");
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? "" : `_${i}`;
    const path = await join(folder, `Yfokon_avant_synchro_${date}${suffix}.yfdb`);
    if (await exists(path)) continue;
    await data.copyTo(path);
    return path;
  }
}
