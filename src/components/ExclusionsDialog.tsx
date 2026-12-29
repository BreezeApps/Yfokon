import * as Dialog from "@radix-ui/react-dialog";
import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { type DataStore } from "@/lib/db/dataStore";
import { getExclusions, setExclusions, type ExclusionTarget } from "@/lib/exclusions";
import { type Board } from "@/lib/types/Board";
import { type Collection } from "@/lib/types/Collection";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";

const LABELS: Record<ExclusionTarget, string> = {
  widget: "Exclusions_Widget",
  notifications: "Exclusions_Notifications",
  byDate: "By_Date",
};

type Excluded = Partial<Record<ExclusionTarget, Set<string>>>;

export function ExclusionsDialog({
  dbService,
  targets,
  open,
  onClose,
  onSaved,
}: {
  dbService: DataStore;
  targets: ExclusionTarget[];
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [boards, setBoards] = useState<Board[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [excluded, setExcluded] = useState<Excluded>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const [boards, collections, ...lists] = await Promise.all([
        dbService.getAllBoards(),
        dbService.getAllCollections(),
        ...targets.map((target) => getExclusions(dbService, target)),
      ]);
      if (cancelled) return;
      setBoards(boards);
      setCollections(collections);
      setExcluded(Object.fromEntries(targets.map((target, i) => [target, new Set(lists[i])])));
    })();
    return () => {
      cancelled = true;
    };
  }, [open, dbService, targets.join()]);

  function toggle(target: ExclusionTarget, uid: string, checked: boolean) {
    setExcluded((previous) => {
      const next = new Set(previous[target]);
      if (checked) next.add(uid);
      else next.delete(uid);
      return { ...previous, [target]: next };
    });
  }

  async function save() {
    setSaving(true);
    try {
      const known = new Set([...boards, ...collections].map((item) => item.uid));
      for (const target of targets) {
        await setExclusions(
          dbService,
          target,
          [...(excluded[target] ?? [])].filter((uid) => known.has(uid)),
        );
      }
      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  function cells(uid: string | undefined, boardUid?: string) {
    return targets.map((target) => {
      const inherited = boardUid !== undefined && (excluded[target]?.has(boardUid) ?? false);
      return (
        <td key={target} className="text-center">
          <Checkbox
            className="pointer-coarse:size-6"
            aria-label={t(LABELS[target])}
            disabled={!uid || inherited}
            checked={inherited || (uid !== undefined && (excluded[target]?.has(uid) ?? false))}
            onCheckedChange={(checked) => uid && toggle(target, uid, checked === true)}
          />
        </td>
      );
    });
  }

  return (
    <Dialog.Root open={open} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-1rem)] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 transform flex-col rounded-lg bg-white p-4 text-gray-900 shadow-lg sm:max-w-xl sm:p-6 dark:bg-gray-800 dark:text-white"
        >
          <Dialog.Title className="text-lg font-bold">{t("Exclusions")}</Dialog.Title>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{t("Exclusions_Help")}</p>
          <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
            <table className="w-full border-collapse">
              <thead className="sticky top-0 bg-white dark:bg-gray-800">
                <tr className="text-sm">
                  <th className="py-2 text-left font-semibold">{t("Exclusions_Name")}</th>
                  {targets.map((target) => (
                    <th key={target} className="px-2 py-2 font-semibold">
                      {t(LABELS[target])}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {boards.map((board) => (
                  <Fragment key={board.id}>
                    <tr className="border-t border-gray-200 dark:border-gray-700">
                      <td className="py-2 font-semibold break-words pointer-coarse:py-3">{board.name}</td>
                      {cells(board.uid)}
                    </tr>
                    {collections
                      .filter((collection) => collection.board_id === board.id)
                      .map((collection) => (
                        <tr key={collection.id}>
                          <td className="py-1.5 pl-5 break-words pointer-coarse:py-3">{collection.names}</td>
                          {cells(collection.uid, board.uid)}
                        </tr>
                      ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Dialog.Close asChild>
              <Button variant="secondary">{t("Cancel")}</Button>
            </Dialog.Close>
            <Button onClick={save} disabled={saving}>
              {t("Save")}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
