import { useEffect, useRef, useState } from "react";
import App from "./App";
import { DatabaseService } from "./lib/db/dbClass";
import ErrorBoundary from "./components/ErrorBondary";
import { useLoadingScreen } from "./Hooks/useLoadingScreen";
import i18n from "./lib/i18n";
import { t } from "i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { exit } from "@tauri-apps/plugin-process";
import { load } from "@tauri-apps/plugin-store";
import { FirstStartScreen } from "./components/FirstStartScreen";
import { getConfig, setConfig } from "./lib/db/dbManager";
import { isMobile } from "./lib/platform";
import { applyTheme, toTheme } from "./lib/theme";
import { flushSync } from "./Hooks/useSync";
import { applyFontSize, toFontSize } from "./lib/fontSize";

async function applySavedPreferences() {
  applyTheme(toTheme(await getConfig("theme")));
  applyFontSize(toFontSize(await getConfig("fontSize")));
  const lang = await getConfig("lang");
  if (typeof lang === "string" && lang !== "") {
    await i18n.changeLanguage(lang);
  }
}

/**
 * The `LoadApp` component applies the saved preferences, shows the first start screen when no database
 * has been configured yet, opens the database, and saves the current board when the window closes.
 */
export function LoadApp() {
  const [dbService, setDbService] = useState<DatabaseService | null>(null);
  const [currentBoard, setCurrentBoard] = useState<number>(1);
  const [showFirstScreen, setShowFirstScreen] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const { showLoading, hideLoading } = useLoadingScreen();
  const started = useRef(false);
  const latest = useRef({ dbService, currentBoard });

  useEffect(() => {
    latest.current = { dbService, currentBoard };
    // Mobile systems kill apps without warning: do not wait for the window to close
    if (dbService) setConfig("lastOpenBoard", currentBoard.toString());
  }, [dbService, currentBoard]);

  async function initDatabase() {
    showLoading(t("loading_db"));
    try {
      await latest.current.dbService?.close();
      const service = await DatabaseService.create();
      const lastOpenBoard = await getConfig("lastOpenBoard");
      setCurrentBoard(parseInt(String(lastOpenBoard)) || 1);
      setDbService(service);
      setError(null);
    } catch (e) {
      console.error("Failed to open the database:", e);
      setError(String(e));
    } finally {
      hideLoading();
    }
  }

  async function init() {
    try {
      await applySavedPreferences();
    } catch (e) {
      console.error("Failed to apply the saved preferences:", e);
    }
    if (await getConfig("dbFolder")) {
      await initDatabase();
    } else {
      setShowFirstScreen(true);
    }
  }

  useEffect(() => {
    // StrictMode runs effects twice in development: never open the database twice
    if (started.current) return;
    started.current = true;
    init().catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    if (isMobile) return;
    const unlisten = getCurrentWindow().onCloseRequested(async (event) => {
      event.preventDefault();
      try {
        const { dbService, currentBoard } = latest.current;
        if (dbService) {
          const config = await load("config.json");
          await config.set("lastOpenBoard", currentBoard.toString());
          await config.save();
          await flushSync();
          await dbService.close();
        }
      } catch (e) {
        console.error("Failed to save before closing:", e);
      } finally {
        await exit();
      }
    });
    return () => {
      unlisten.then((stop) => stop());
    };
  }, []);

  return (
    <ErrorBoundary>
      {showFirstScreen ? (
        <FirstStartScreen
          onDone={async () => {
            setShowFirstScreen(false);
            await initDatabase();
          }}
        />
      ) : error !== null ? (
        <div className="p-6 text-center">
          <h1 className="text-xl font-bold">{t("db_open_error")}</h1>
          <p className="mt-2 break-words">{error}</p>
        </div>
      ) : dbService ? (
        <App
          dbService={dbService}
          reloadDb={initDatabase}
          currentBoard={currentBoard}
          setCurrentBoard={setCurrentBoard}
        />
      ) : null}
    </ErrorBoundary>
  );
}
