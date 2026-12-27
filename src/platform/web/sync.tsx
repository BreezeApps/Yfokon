import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Devices } from "@/components/SyncSettings";
import { Button } from "@/components/ui/button";
import { type DataStore } from "@/lib/db/dataStore";
import { whenNotDragging } from "@/lib/dragging";
import { ApiFailure } from "@/lib/sync/api";
import type { Role, SharingActions } from "@/lib/sync/sharing";
import { type RemoteStore } from "./remoteStore";
import { useSession } from "./session";

const PERIOD = 30_000;

/** After the login, the page offers to add the shared board. */
function LoginButton() {
  const { t } = useTranslation();
  return (
    <Button type="button" size="sm" onClick={() => window.location.assign("/auth/login")}>
      {t("Sync_Connect")}
    </Button>
  );
}

function GuestBanner({ role }: { role: Role }) {
  const { t } = useTranslation();
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-center gap-3 bg-blue-100 px-4 py-2 text-gray-900">
      {t(role === "edit" ? "Share_Guest_Edit" : "Share_Guest_Read")}
      <LoginButton />
    </div>
  );
}

function Account() {
  const { t } = useTranslation();
  const { api, email } = useSession();
  if (email === null) return <LoginButton />;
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
): {
  settings: ReactNode;
  banner: (openSettings: () => void) => ReactNode;
  sharing: SharingActions | null;
  guestRole: Role | null;
} {
  const { api, guestRole } = useSession();
  const sharing = useMemo<SharingActions | null>(
    () =>
      guestRole !== null
        ? null
        : {
            list: () => api.shares(),
            setMember: (uid, email, role) => api.setMember(uid, email, role),
            setLink: (uid, access, role) => api.setLink(uid, access, role),
            removeLink: (uid) => api.removeLink(uid),
          },
    [api, guestRole],
  );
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
        // The login page shows up by itself, or the end of the link
        if (e instanceof ApiFailure && ["unauthorized", "expired"].includes(e.reason)) window.location.reload();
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

  return {
    settings: <Account />,
    banner: () => (
      <>
        {guestRole !== null && <GuestBanner role={guestRole} />}
        {offline && <OfflineBanner />}
      </>
    ),
    sharing,
    guestRole,
  };
}
