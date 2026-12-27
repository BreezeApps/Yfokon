import { save, ask } from "@tauri-apps/plugin-dialog";
import { exists } from "@tauri-apps/plugin-fs";
import { join, appConfigDir } from "@tauri-apps/api/path";
import { getConfig, setConfig } from "@/platform/tauri/config";
import { DatabaseService } from "./dbClass";
import { t } from "i18next";

export async function chooseDbFolder(): Promise<string | null> {
  const prevPath = await getDbPath();
  const folder = await save({
    canCreateDirectories: true,
    defaultPath: prevPath,
    filters: [{ name: "Yfokon", extensions: ["yfdb"] }],
    title: "Choisissez où stocker votre base de données Yfokon",
  });

  if (!folder) return null;

  return folder.replace(/\.[^./\\]*$/, "") + ".yfdb";
}

export async function setDbFolder({
  reloadDb,
  dbService,
  newPath,
}: {
  reloadDb: () => Promise<void>;
  dbService: DatabaseService;
  newPath: string;
}) {
  const useExisting =
    (await exists(newPath)) &&
    (await ask(t("EraseOrUseText"), {
      okLabel: t("EraseOrUseOk"),
      cancelLabel: t("EraseOrUseCancel"),
      kind: "warning",
      title: t("EraseOrUseTitle"),
    }));

  if (!useExisting) await dbService.copyTo(newPath);
  await setConfig("dbFolder", newPath);
  await reloadDb();
}

export async function getDbPath(): Promise<string> {
  const dbFolder = await getConfig("dbFolder");
  return typeof dbFolder === "string" && dbFolder !== ""
    ? dbFolder
    : await join(await appConfigDir(), "Yfokon.yfdb");
}
