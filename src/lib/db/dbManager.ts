import { save, ask } from "@tauri-apps/plugin-dialog";
import { exists } from "@tauri-apps/plugin-fs";
import { join, appConfigDir } from "@tauri-apps/api/path";
import { getConfig, setConfig } from "@/platform/tauri/config";
import { DatabaseService } from "./dbClass";
import { t } from "i18next";

/**
 * This function allows the user to choose a folder to store a database, updating the
 * configuration and reloading the database if necessary.
 * @returns The function `chooseDbFolder` returns a `Promise` that resolves to a `string` representing
 * the selected folder path where the database will be stored. If the user cancels the folder selection
 * or an error occurs during the process, it returns `null`.
 */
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

/**
 * The function `setDbFolder` moves to another database file: it copies the current
 * database to the new path (or uses the file already there, if the user wants to), then opens it.
 */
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

/**
 * Returns the path of the database file: the configured one, or the default one in the app's
 * configuration directory. SQLite creates the file when it opens it.
 */
export async function getDbPath(): Promise<string> {
  const dbFolder = await getConfig("dbFolder");
  return typeof dbFolder === "string" && dbFolder !== ""
    ? dbFolder
    : await join(await appConfigDir(), "Yfokon.yfdb");
}
