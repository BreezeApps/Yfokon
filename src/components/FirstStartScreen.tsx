import { chooseDbFolder, getDbPath } from "@/lib/db/dbManager";
import { setConfig } from "@/platform/tauri/config";
import { t } from "i18next";
import { useEffect, useState } from "react";
import { Button } from "./ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import {
  changeLanguage,
  getCurrentLanguage,
  getLanguages,
} from "@/lib/i18n";
import { applyTheme, toTheme, type Theme } from "@/lib/theme";
import { isMobile } from "@/lib/platform";
import { CheckCircle2 } from "lucide-react";

export function FirstStartScreen({ onDone }: { onDone: () => Promise<void> }) {
  const [dbPath, setDbPath] = useState<string>("");
  const [language, setLanguage] = useState<string>(getCurrentLanguage());
  const [theme, setTheme] = useState<Theme>("system");
  const languages = getLanguages();

  useEffect(() => {
    async function getInfo() {
      setDbPath(await getDbPath());
    }
    getInfo();
  }, []);

  async function saveParams() {
    await changeLanguage(language);
    await setConfig("theme", theme);
    await setConfig("dbFolder", dbPath || (await getDbPath()));
    await onDone();
  }

  return (
    <div className="fixed inset-0 flex overflow-y-auto bg-linear-to-br from-slate-50 to-slate-100 dark:from-slate-950 dark:to-slate-900 z-50 p-4 sm:p-6">
      <div className="m-auto w-full max-w-2xl space-y-6 sm:space-y-8 animate-fade-in">
        {/* Header */}
        <div className="text-center space-y-2 mb-6 sm:mb-12">
          <h1 className="text-3xl sm:text-5xl font-bold bg-linear-to-r from-blue-600 to-blue-800 dark:from-blue-400 dark:to-blue-600 bg-clip-text text-transparent">
            {t("Welcome")}
          </h1>
          <p className="text-slate-600 dark:text-slate-400 text-lg">
            {t("SetupTheApplication")}
          </p>
        </div>

        {/* Settings Cards */}
        <div className="space-y-6">
          {/* Language Selection */}
          <div className="bg-white dark:bg-slate-800 rounded-lg shadow-md p-6 border border-slate-200 dark:border-slate-700 hover:shadow-lg transition-shadow duration-300">
            <div className="flex items-center gap-3 mb-4">
              <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                {t("ChooseLanguage")}
              </h2>
            </div>
            <Select
              onValueChange={(value) => {
                changeLanguage(value);
                setLanguage(value);
              }}
              value={language}
            >
              <SelectTrigger className="w-full">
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

          {/* Theme Selection */}
          <div className="bg-white dark:bg-slate-800 rounded-lg shadow-md p-6 border border-slate-200 dark:border-slate-700 hover:shadow-lg transition-shadow duration-300">
            <div className="flex items-center gap-3 mb-4">
              <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                {t("ChooseTheme")}
              </h2>
            </div>
            <Select
              onValueChange={(value) => {
                setTheme(toTheme(value));
                applyTheme(toTheme(value));
              }}
              value={theme}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder={"Theme"} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="light">{t("light_theme")}</SelectItem>
                <SelectItem value="dark">{t("dark_theme")}</SelectItem>
                <SelectItem value="system">{t("system_theme")}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Database Path Selection: mobile apps can only use their own folder */}
          {!isMobile && (
          <div className="bg-white dark:bg-slate-800 rounded-lg shadow-md p-6 border border-slate-200 dark:border-slate-700 hover:shadow-lg transition-shadow duration-300">
            <div className="flex items-center gap-3 mb-4">
              <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                {t("DefaultPathWelcome")}
              </h2>
            </div>
            <div className="bg-slate-50 dark:bg-slate-700/50 rounded p-3 mb-4 border border-slate-200 dark:border-slate-600">
              <p className="text-sm text-slate-600 dark:text-slate-400 truncate">
                {dbPath || "No path selected"}
              </p>
            </div>
            <Button
              variant="outline"
              className="w-full"
              onClick={async () => setDbPath((await chooseDbFolder()) || dbPath)}
            >
              {t("ChooseOtherPath")}
            </Button>
          </div>
          )}
        </div>

        {/* Action Button */}
        <div className="pt-6">
          <Button
            className="w-full bg-linear-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 text-white font-semibold py-3 rounded-lg shadow-md hover:shadow-lg transition-all duration-300 flex items-center justify-center gap-2"
            onClick={saveParams}
          >
            <CheckCircle2 className="w-5 h-5" />
            {t("LetsGo")}
          </Button>
        </div>
      </div>

      <style>{`
        @keyframes fadeIn {
          from {
            opacity: 0;
            transform: translateY(10px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        .animate-fade-in {
          animation: fadeIn 0.5s ease-out;
        }
      `}</style>
    </div>
  );
}
