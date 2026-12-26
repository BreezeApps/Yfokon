import { useEffect, useState, useSyncExternalStore } from "react";
import { type DatabaseService } from "@/lib/db/dbClass";
import { whenNotDragging } from "@/lib/dragging";
import { createSyncService } from "@/lib/sync/createSyncService";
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
export function useSync(dbService: DatabaseService, reload: () => void) {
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
  return { service, status };
}
