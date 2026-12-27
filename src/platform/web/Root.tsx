import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { t as translate } from "i18next";
import App from "@/App";
import ErrorBoundary from "@/components/ErrorBondary";
import { Button } from "@/components/ui/button";
import { applySavedPreferences } from "@/lib/preferences";
import { Api, ApiFailure, GuestApi, type FailureReason } from "@/lib/sync/api";
import { type SharedBoard } from "@/lib/sync/sharing";
import { RemoteStore } from "./remoteStore";
import { SessionContext, type Session } from "./session";
import { currentShareToken, forgetShareToken } from "./shareLink";
import { getConfig, setConfig } from "./system";

type State =
  | { page: "loading" }
  | { page: "login"; forLink: boolean }
  | { page: "join"; shared: SharedBoard; token: string }
  | { page: "gone" }
  | { page: "error"; reason: FailureReason }
  | { page: "ready"; store: RemoteStore; session: Session };

const send = (url: string, init?: RequestInit) => fetch(url, init);
const api = new Api("", null, send);

/** The change is not saved: say so, since it does not show up on the page either. */
function reportFailure(reason: FailureReason) {
  if (reason === "unauthorized" || reason === "expired") window.location.reload();
  else window.alert(translate(reason === "unreachable" ? "Web_Not_Saved" : `Sync_Error_${reason}`));
}

/** The app in a browser: asks to log in, loads the account, then shows the same interface. */
export function Root() {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ page: "loading" });
  const [currentBoard, setCurrentBoard] = useState(0);
  const started = useRef(false);

  /** @param boardUid - The board to show, or the last one. */
  const openAccount = useCallback(async (boardUid?: string) => {
    const { email } = await api.me();
    const store = new RemoteStore(api, reportFailure);
    await store.refresh();
    const boards = await store.getAllBoards();
    const last = boardUid ?? (await getConfig("lastOpenBoard"));
    setCurrentBoard((boards.find(({ uid }) => uid === last) ?? boards[0])?.id ?? 0);
    setState({ page: "ready", store, session: { api, email, guestRole: null } });
  }, []);

  const openAsGuest = useCallback(async (shared: SharedBoard, token: string) => {
    const guestApi = new GuestApi("", token, send);
    const store = new RemoteStore(guestApi, reportFailure);
    await store.refresh();
    setCurrentBoard((await store.getAllBoards())[0]?.id ?? 0);
    const session = { api: guestApi, email: null, guestRole: shared.role };
    setState({ page: "ready", store, session });
  }, []);

  /** Runs an action that ends on another page, or shows why it failed. */
  const run = useCallback(async (action: () => Promise<void>) => {
    setState({ page: "loading" });
    try {
      await action();
    } catch (e) {
      const reason = e instanceof ApiFailure ? e.reason : "server";
      if (!(e instanceof ApiFailure)) console.error(e);
      if (reason === "unauthorized") {
        setState({ page: "login", forLink: currentShareToken() !== null });
      } else if (reason === "expired" && currentShareToken()) {
        forgetShareToken();
        setState({ page: "gone" });
      } else setState({ page: "error", reason });
    }
  }, []);

  const open = useCallback(
    () =>
      run(async () => {
        const token = currentShareToken();
        if (!token) return await openAccount();
        const shared = await api.openShared(token);
        if (shared.joined) {
          forgetShareToken();
          await openAccount(shared.board_uid);
        } else if (shared.logged_in) setState({ page: "join", shared, token });
        else await openAsGuest(shared, token);
      }),
    [run, openAccount, openAsGuest],
  );

  useEffect(() => {
    // A link opened in a tab that already shows the app
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [open]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    applySavedPreferences()
      .catch((e) => console.error("Failed to apply the saved preferences:", e))
      .then(open);
  }, [open]);

  if (state.page === "ready") {
    const { store, session } = state;
    return (
      <ErrorBoundary>
        <SessionContext.Provider value={session}>
          <App
            dbService={store}
            reloadDb={open}
            currentBoard={currentBoard}
            setCurrentBoard={(id) => {
              setCurrentBoard(id);
              if (session.guestRole === null) setConfig("lastOpenBoard", store.uidOf(id));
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
          <p>{t(state.forLink ? "Share_Login" : "Web_Login")}</p>
          <Button size="lg" onClick={() => window.location.assign("/auth/login")}>
            {t("Sync_Connect")}
          </Button>
        </>
      )}
      {state.page === "join" && (
        <>
          <p className="max-w-md break-words">
            {t(state.shared.role === "edit" ? "Share_Join_Edit" : "Share_Join_Read")}
            <strong className="block text-2xl">{state.shared.name}</strong>
          </p>
          <div className="flex flex-col items-center gap-2">
            <Button
              size="lg"
              onClick={() =>
                run(async () => {
                  const { board_uid } = await api.joinShared(state.token);
                  forgetShareToken();
                  await openAccount(board_uid);
                })
              }
            >
              {t("Share_Join")}
            </Button>
            {state.shared.access === "public" && (
              <Button
                variant="outline"
                onClick={() => run(() => openAsGuest(state.shared, state.token))}
              >
                {t("Share_Only_Look")}
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() => {
                forgetShareToken();
                open();
              }}
            >
              {t("Share_Ignore")}
            </Button>
          </div>
        </>
      )}
      {state.page === "gone" && (
        <>
          <p role="alert">{t("Share_Gone")}</p>
          <Button onClick={open}>{t("Share_Go_Home")}</Button>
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
