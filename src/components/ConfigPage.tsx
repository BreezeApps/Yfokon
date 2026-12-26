import { useTranslation } from "react-i18next";
import { changeLanguage, getCurrentLanguage, getLanguages } from "../lib/i18n";
import { useEffect, useState } from "react";
import { DatabaseService } from "../lib/db/dbClass";
import { message } from "@tauri-apps/plugin-dialog";
import { Button } from "./ui/button";
import { Label } from "./ui/label";
import { Input } from "./ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { chooseDbFolder, getConfig, getDbPath, setConfig, setDbFolder } from "@/lib/db/dbManager";
import {
  applyFontSize,
  DEFAULT_FONT_SIZE,
  FONT_SIZES,
  toFontSize,
  type FontSize,
} from "@/lib/fontSize";
import { areNotificationsEnabled } from "@/lib/dueNotifications";
import {
  isPermissionGranted,
  requestPermission,
} from "@tauri-apps/plugin-notification";
import { Checkbox } from "./ui/checkbox";
import { applyTheme, toTheme, type Theme } from "@/lib/theme";
import { useBackButton } from "@/Hooks/useBackButton";
import { isMobile } from "@/lib/platform";
import { AboutPage } from "./AboutPage";
import { SyncSettings } from "./SyncSettings";
import { type SyncService, type SyncStatus } from "@/lib/sync/syncService";

type props = {
  dbService: DatabaseService;
  show: boolean;
  setShow: (show: boolean) => void;
  reloadDb: () => Promise<void>;
  onSaved: () => void;
  sync: { service: SyncService | null; status: SyncStatus };
};

/**
 * The `ConfigPage` function handles configuration settings, including theme
 * selection, language selection, font size selection, and advanced settings like database path, backup creation, and backup
 * import.
 */
export function ConfigPage({ dbService, show, setShow, reloadDb, onSaved, sync }: props) {
  const [dbPath, setDbPath] = useState<string | null>("");
  const [language, setLanguage] = useState<string>("");
  const [theme, setTheme] = useState<Theme>("system");
  const [fontSize, setFontSize] = useState<FontSize>(DEFAULT_FONT_SIZE);
  const [notifications, setNotifications] = useState<boolean>(true);
  const [showAbout, setShowAbout] = useState<boolean>(false);
  const { t } = useTranslation();
  const languages = getLanguages();

  async function loadParams() {
    setDbPath(await getDbPath());
    setTheme(toTheme(await getConfig("theme")));
    setFontSize(toFontSize(await getConfig("fontSize")));
    setNotifications(await areNotificationsEnabled());
    setLanguage(getCurrentLanguage());
  }

  async function saveParams() {
    applyTheme(theme);
    applyFontSize(fontSize);
    await setConfig("theme", theme);
    await setConfig("fontSize", fontSize);
    await setConfig("notifications", notifications);
    await changeLanguage(language);
    if (notifications && !(await isPermissionGranted())) {
      await requestPermission();
    }
    onSaved();
    setShow(false);
    if (dbPath && dbPath !== (await getDbPath())) {
      try {
        await setDbFolder({ reloadDb, dbService, newPath: dbPath });
      } catch (error) {
        await message(String(error), { kind: "error" });
        setDbPath(await getDbPath());
      }
    }
  }

  async function cancelSaveParams() {
    await loadParams();
    setShow(false);
  }

  useBackButton(show, cancelSaveParams);

  useEffect(() => {
    loadParams();
  }, []);

  return (
    <>
    <AboutPage show={showAbout} setShow={setShowAbout} />
    <div
      hidden={!show}
      className={`z-48 top-0 h-full w-full absolute overflow-y-auto bg-gray-100 dark:bg-gray-950`}
    >
      {/* <Button onClick={() => setShow(false)} variant={"ghost"}>
        <img className="h-6 ml-2" src="/icons/fermer.svg" />
      </Button> */}
      {/* <button
        className={`absolute text-2xl ml-2`}
        onClick={() => setShow(false)}
      >
        <img className="h-6 dark:invert" src="/icons/fermer.svg" />
      </button> */}
      <h1 className={`my-4 text-center text-3xl font-bold text-gray-900 dark:text-white`}>
        {t("app_config")}
      </h1>
      <form
        name="config"
        className="space-y-6 rounded-lg bg-white dark:bg-gray-900 p-6 shadow-lg md:p-8 lg:p-10"
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="theme">{t("theme")}</Label>
            <Select
              onValueChange={(value) => {
                setTheme(toTheme(value));
              }}
              value={theme}
              defaultValue={theme}
            >
              <SelectTrigger>
                <SelectValue placeholder={"Theme"} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="light">{t("light_theme")}</SelectItem>
                <SelectItem value="dark">{t("dark_theme")}</SelectItem>
                <SelectItem value="system">{t("system_theme")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="language">{t("Language")}</Label>
            <Select
              onValueChange={(value) => {
                setLanguage(value)
              }}
              value={language}
              defaultValue={language}
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={"Languages"}
                  defaultValue={getCurrentLanguage()}
                />
              </SelectTrigger>
              <SelectContent>
                {languages.map((lang) => (
                  <SelectItem key={lang.key} value={lang.value}>
                    {lang.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="fontSize">{t("font_size")}</Label>
            <Select
              onValueChange={(value) => setFontSize(toFontSize(value))}
              value={fontSize}
            >
              <SelectTrigger id="fontSize">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.keys(FONT_SIZES).map((size) => (
                  <SelectItem key={size} value={size}>
                    {t(`font_size_${size}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-3 pointer-coarse:min-h-11">
            <Checkbox
              id="notifications"
              className="pointer-coarse:size-6"
              checked={notifications}
              onCheckedChange={(checked) => setNotifications(checked === true)}
            />
            <Label htmlFor="notifications">{t("Due_Notifications")}</Label>
          </div>
        </div>
        {show && <SyncSettings service={sync.service} status={sync.status} />}
        {/* <div className="space-y-4">
          <h2 className="text-lg font-semibold text-gray-700 dark:text-white">
            {t("Feature_Toggles")}
          </h2>
        </div> */}
        <div className="space-y-4">
          <div>
            {/* Mobile apps can only keep the database in their own folder */}
            <div className="space-y-2" hidden={isMobile}>
              {/*<button
                type="button"
                id="plugin-button"
                // onClick="go_plugin_window()"
                className="rounded bg-blue-500 px-4 py-2 font-bold text-white hover:bg-blue-700"
              >
                {t("GoPlugin")}
              </button>*/}
              <Button
                onClick={async () =>
                  setDbPath(await chooseDbFolder() || dbPath)
                }
              >
                {t("data_file")}
              </Button>
              <Input value={dbPath ?? "Erreur"} disabled={true} />
            </div>
            <div id="backup-dir" className="flex space-x-4">
              <Button
                type="button"
                id="backup-button"
                onClick={async () => {
                  const isValid = await dbService.createBackup();
                  if (isValid === null) return;
                  if (isValid) {
                    message(t("Backup_Success_Title"), {
                      title: t("Backup_Success"),
                      kind: "info",
                    });
                  } else {
                    message(t("Backup_Error_Title"), {
                      title: t("Backup_Error"),
                      kind: "error",
                    });
                  }
                }}
              >
                {t("Make_Backup")}
              </Button>
              {/* <Button
                type="button"
                id="backup-import-button"
                // onClick={async () => {console.log(await dbService.importBackup())}}
                onClick={() => {
                  message(t("Future_Function"), { kind: "warning" });
                }}
              >
                {t("Backup_Import")}
              </Button> */}
            </div>
          </div>
        </div>
        <div style={{ width: "100%", display: "flex", justifyContent: "flex-end" }}>
          <Button onClick={() => setShowAbout(true)} style={{ cursor: "pointer" }} className="mr-2">
            {t("About")}
          </Button>
          <Button onClick={() => cancelSaveParams()} style={{ cursor: "pointer" }} className="mr-2">
            {t("Cancel")}
          </Button>
          <Button onClick={() => saveParams()} style={{ cursor: "pointer" }}>
            {t("Save")}
          </Button>
        </div>
      </form>
    </div>
    </>
  );
}
