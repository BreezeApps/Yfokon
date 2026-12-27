import { useCallback, useEffect, useMemo, useState } from "react";
import { type Board } from "@/lib/types/Board";
import type { Role, Share, SharingActions } from "@/lib/sync/sharing";

const PERIOD = 60_000;
/** Offline, the last known roles still apply. */
const CACHE = "shares";

function readCache(): Share[] {
  try {
    return JSON.parse(localStorage.getItem(CACHE) ?? "[]");
  } catch {
    return [];
  }
}

/** Who may do what with each board. */
export function useShares(
  sharing: SharingActions | null,
  guestRole: Role | null,
  boards: Board[],
) {
  const [shares, setShares] = useState<Share[]>(readCache);
  // A new board may come from someone else
  const uids = boards.map(({ uid }) => uid).join();

  const update = useCallback((change: (shares: Share[]) => Share[]) => {
    setShares((previous) => {
      const next = change(previous);
      localStorage.setItem(CACHE, JSON.stringify(next));
      return next;
    });
  }, []);

  useEffect(() => {
    if (!sharing) return;
    let stopped = false;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const list = await sharing.list();
        if (!stopped) update(() => list);
      } catch (e) {
        console.warn("Failed to read the shared tabs:", e);
      }
    };
    refresh();
    const interval = setInterval(refresh, PERIOD);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [sharing, uids, update]);

  const byUid = useMemo(
    () => new Map(sharing ? shares.map((share) => [share.board_uid, share]) : []),
    [sharing, shares],
  );

  return {
    shareOf: (board: Board | undefined) => byUid.get(board?.uid ?? ""),
    roleOf: (board: Board | undefined): Role | "owner" =>
      guestRole ?? byUid.get(board?.uid ?? "")?.role ?? "owner",
    replace: (share: Share) =>
      update((list) => [...list.filter((s) => s.board_uid !== share.board_uid), share]),
  };
}
