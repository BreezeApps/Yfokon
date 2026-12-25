import { save, ask } from "@tauri-apps/plugin-dialog";
import { exists } from "@tauri-apps/plugin-fs";
import { join, appConfigDir } from "@tauri-apps/api/path";
import { load } from "@tauri-apps/plugin-store";
import { DatabaseService } from "./dbClass";
import { t } from "i18next";

/**
 * The function `getConfig` asynchronously loads a JSON configuration file and retrieves a specific key
 * from it.
 * @param {string} key - The `key` parameter in the `getConfig` function is a string that represents
 * the specific configuration key that you want to retrieve from the `config.json` file.
 * @returns The `getConfig` function is returning the value associated with the specified key from the
 * `config.json` file after loading it asynchronously.
 */
export async function getConfig(key: string) {
  const config = await load("config.json");

  return await config.get(key);
}

/**
 * The function `setConfig` asynchronously loads a JSON configuration file and sets a key-value pair in
 * the configuration.
 * @param {string} key - The `key` parameter is a string that represents the key under which the
 * `value` will be stored in the configuration file.
 * @param {unknown} value - The `value` parameter in the `setConfig` function is of type `unknown`,
 * which means it can be any type. It is the value that you want to set for the specified `key` in the
 * configuration file.
 * @returns the result of setting the key-value pair in the config object.
 */
export async function setConfig(key: string, value: unknown) {
  const config = await load("config.json");

  return await config.set(key, value);
}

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
