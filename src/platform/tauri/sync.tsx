import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { SyncBanner, SyncSettings } from "@/components/SyncSettings";
import { type DataStore } from "@/lib/db/dataStore";
import { type DatabaseService } from "@/lib/db/dbClass";
import { whenNotDragging } from "@/lib/dragging";
import { createSyncService } from "./createSyncService";
import type { Role, SharingActions } from "@/lib/sync/sharing";
import { type SyncService, type SyncStatus } from "@/lib/sync/syncService";

const OFF: SyncStatus = { state: "off", failure: null };
const noStatus = () => OFF;
const noSubscription = () => () => {};

let current: SyncService | null = null;

/** To call before the app closes. */
export async function flushSync() {
  await current?.flush();
}

/** Syncs the open database for as long as the component is displayed. */
export function useSync(
  data: DataStore,
  reload: () => void,
): {
  settings: ReactNode;
  banner: (openSettings: () => void) => ReactNode;
  /** `null` when nothing can be shared. */
  sharing: SharingActions | null;
  /** What a visitor may do. `null` for everyone else. */
  guestRole: Role | null;
} {
  const dbService = data as DatabaseService;
  const [service, setService] = useState<SyncService | null>(null);

  useEffect(() => {
    const created = createSyncService(dbService, () => whenNotDragging(reload));
    const updateVisibility = () =>
      created.setVisible(document.visibilityState === "visible");
    current = created;
    setService(created);
    created
      .start(document.visibilityState === "visible")
      .catch((e) => console.error("Failed to start the sync:", e));
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      document.removeEventListener("visibilitychange", updateVisibility);
      created.stop();
      if (current === created) current = null;
    };
  }, [dbService, reload]);

  const status = useSyncExternalStore(
    service?.subscribe ?? noSubscription,
    service?.getStatus ?? noStatus,
  );
  return {
    settings: <SyncSettings service={service} status={status} />,
    banner: (openSettings) => <SyncBanner status={status} openSettings={openSettings} />,
    sharing: status.state === "linked" ? (service?.sharing ?? null) : null,
    guestRole: null,
  };
}
