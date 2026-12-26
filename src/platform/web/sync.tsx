import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Devices } from "@/components/SyncSettings";
import { Button } from "@/components/ui/button";
import { type DataStore } from "@/lib/db/dataStore";
import { whenNotDragging } from "@/lib/dragging";
import { ApiFailure } from "@/lib/sync/api";
import { type RemoteStore } from "./remoteStore";
import { useSession } from "./session";

const PERIOD = 30_000;

function Account() {
  const { t } = useTranslation();
  const { api, email } = useSession();
  return (
    <section aria-labelledby="sync-title" className="space-y-4 text-gray-900 dark:text-white">
      <h2 id="sync-title" className="text-lg font-semibold">
        {t("Web_Account")}
      </h2>
      <p>
        <strong className="break-words">{email}</strong>
      </p>
      <Devices service={api} />
      <Button
        type="button"
        variant="outline"
        onClick={async () => {
          await api.request("POST", "/auth/logout").catch(() => {});
          window.location.reload();
        }}
      >
        {t("Sync_Disconnect")}
      </Button>
    </section>
  );
}

function OfflineBanner() {
  const { t } = useTranslation();
  return (
    <div role="status" className="shrink-0 bg-amber-200 px-4 py-2 text-center text-gray-900">
      {t("Web_Offline")}
    </div>
  );
}

/** Regularly fetches what the other devices changed. */
export function useSync(
  data: DataStore,
  reload: () => void,
): { settings: ReactNode; banner: (openSettings: () => void) => ReactNode } {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const store = data as RemoteStore;
    let stopped = false;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const news = await store.refresh();
        if (stopped) return;
        setOffline(false);
        if (news) whenNotDragging(reload);
      } catch (e) {
        // The login page shows up by itself
        if (e instanceof ApiFailure && e.reason === "unauthorized") window.location.reload();
        else if (!stopped) setOffline(true);
      }
    };
    const interval = setInterval(refresh, PERIOD);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      stopped = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [data, reload]);

  return { settings: <Account />, banner: () => offline && <OfflineBanner /> };
}
