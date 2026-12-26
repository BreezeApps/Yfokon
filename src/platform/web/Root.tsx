import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { t as translate } from "i18next";
import App from "@/App";
import ErrorBoundary from "@/components/ErrorBondary";
import { Button } from "@/components/ui/button";
import { applySavedPreferences } from "@/lib/preferences";
import { Api, ApiFailure, type FailureReason } from "@/lib/sync/api";
import { RemoteStore } from "./remoteStore";
import { SessionContext } from "./session";
import { getConfig, setConfig } from "./system";

type State =
  | { page: "loading" }
  | { page: "login" }
  | { page: "error"; reason: FailureReason }
  | { page: "ready"; store: RemoteStore; email: string };

const api = new Api("", null, (url, init) => fetch(url, init));

/** The change is not saved: say so, since it does not show up on the page either. */
function reportFailure(reason: FailureReason) {
  if (reason === "unauthorized") window.location.reload();
  else window.alert(translate(reason === "unreachable" ? "Web_Not_Saved" : `Sync_Error_${reason}`));
}

/** The app in a browser: asks to log in, loads the account, then shows the same interface. */
export function Root() {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ page: "loading" });
  const [currentBoard, setCurrentBoard] = useState(0);
  const started = useRef(false);

  const open = useCallback(async () => {
    setState({ page: "loading" });
    try {
      const { email } = await api.me();
      const store = new RemoteStore(api, reportFailure);
      await store.refresh();
      const boards = await store.getAllBoards();
      const last = await getConfig("lastOpenBoard");
      setCurrentBoard((boards.find(({ id }) => store.uidOf(id) === last) ?? boards[0])?.id ?? 0);
      setState({ page: "ready", store, email });
    } catch (e) {
      const reason = e instanceof ApiFailure ? e.reason : "server";
      if (!(e instanceof ApiFailure)) console.error(e);
      setState(reason === "unauthorized" ? { page: "login" } : { page: "error", reason });
    }
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    applySavedPreferences()
      .catch((e) => console.error("Failed to apply the saved preferences:", e))
      .then(open);
  }, [open]);

  if (state.page === "ready") {
    const { store, email } = state;
    return (
      <ErrorBoundary>
        <SessionContext.Provider value={{ api, email }}>
          <App
            dbService={store}
            reloadDb={open}
            currentBoard={currentBoard}
            setCurrentBoard={(id) => {
              setCurrentBoard(id);
              setConfig("lastOpenBoard", store.uidOf(id));
            }}
          />
        </SessionContext.Provider>
      </ErrorBoundary>
    );
  }

  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-6 bg-gray-100 p-6 text-center text-gray-900 dark:bg-gray-900 dark:text-white">
      <h1 className="text-4xl font-bold">Yfokon</h1>
      {state.page === "loading" && <p role="status">{t("Web_Loading")}</p>}
      {state.page === "login" && (
        <>
          <p>{t("Web_Login")}</p>
          <Button size="lg" onClick={() => window.location.assign("/auth/login")}>
            {t("Sync_Connect")}
          </Button>
        </>
      )}
      {state.page === "error" && (
        <>
          <p role="alert">
            {t(state.reason === "unreachable" ? "Web_Unreachable" : `Sync_Error_${state.reason}`)}
          </p>
          <Button onClick={open}>{t("Web_Retry")}</Button>
        </>
      )}
    </main>
  );
}
