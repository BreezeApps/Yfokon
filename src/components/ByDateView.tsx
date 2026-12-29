import { memo, RefObject, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ListFilter } from "lucide-react";
import { type DataStore } from "@/lib/db/dataStore";
import { getExclusions, isExcluded } from "@/lib/exclusions";
import { type Board } from "@/lib/types/Board";
import { type Collection } from "@/lib/types/Collection";
import { type Task } from "@/lib/types/Task";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Label } from "./ui/label";
import { TaskComp } from "./TaskComp";
import { type TaskTooltipHandle } from "./TaskTooltip";

type Entry = { task: Task; board: Board; collection: Collection; due: number | null };
type Group = { key: string; title: string; late: boolean; entries: Entry[] };

function dayKey(time: number) {
  const date = new Date(time);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function sortByDate(entries: Entry[]): Entry[] {
  return [...entries].sort(
    (a, b) =>
      (a.due === null ? 1 : 0) - (b.due === null ? 1 : 0) ||
      (a.due ?? 0) - (b.due ?? 0) ||
      a.task.task_order - b.task.task_order ||
      a.task.id - b.task.id,
  );
}

function groupByDay(entries: Entry[], language: string, labels: { late: string; noDate: string }): Group[] {
  const now = Date.now();
  const today = dayKey(now);
  const format = new Intl.DateTimeFormat(language, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const groups: Group[] = [];
  for (const entry of sortByDate(entries)) {
    const late = entry.due !== null && entry.due < now && entry.task.status !== "done" && dayKey(entry.due) !== today;
    const key = entry.due === null ? "none" : late ? "late" : dayKey(entry.due);
    let group = groups.find((group) => group.key === key);
    if (!group) {
      const title = key === "none" ? labels.noDate : key === "late" ? labels.late : format.format(entry.due!);
      group = { key, title, late, entries: [] };
      groups.push(group);
    }
    group.entries.push(entry);
  }
  return groups;
}

export const ByDateView = memo(function ByDateView({
  dbService,
  boards,
  reloadKey,
  reload,
  isReadOnly,
  contextMenuTask,
  editTask,
  tooltip,
  openExclusions,
}: {
  dbService: DataStore;
  boards: Board[];
  reloadKey: number;
  reload: () => void;
  isReadOnly: (board: Board) => boolean;
  contextMenuTask: (e: React.MouseEvent, id: number) => void;
  editTask: (id: number) => void;
  tooltip: RefObject<TaskTooltipHandle | null>;
  openExclusions: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [showDone, setShowDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [collections, tasks, excludedList] = await Promise.all([
        dbService.getAllCollections(),
        dbService.getAllTasks(),
        getExclusions(dbService, "byDate"),
      ]);
      if (cancelled) return;
      const excluded = new Set(excludedList);
      const boardsById = new Map(boards.map((board) => [board.id, board]));
      const collectionsById = new Map(collections.map((collection) => [collection.id, collection]));
      setEntries(
        tasks.flatMap((task) => {
          const collection = collectionsById.get(task.collection_id);
          const board = collection && boardsById.get(collection.board_id);
          if (!collection || !board || isExcluded(excluded, board.uid, collection.uid)) return [];
          const time = task.due_date ? new Date(task.due_date).getTime() : NaN;
          return [{ task, board, collection, due: Number.isNaN(time) ? null : time }];
        }),
      );
    })().catch((error) => console.error("Failed to load the tasks by date:", error));
    return () => {
      cancelled = true;
    };
  }, [dbService, boards, reloadKey]);

  const visible = showDone ? entries : entries.filter(({ task }) => task.status !== "done");
  const groups = groupByDay(visible, i18n.language, { late: t("By_Date_Late"), noDate: t("NoDue") });
  const time = new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit" });

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 pointer-coarse:min-h-11">
          <Checkbox
            id="by-date-done"
            className="pointer-coarse:size-6"
            checked={showDone}
            onCheckedChange={(checked) => setShowDone(checked === true)}
          />
          <Label htmlFor="by-date-done">{t("By_Date_Show_Done")}</Label>
        </div>
        <Button variant="secondary" onClick={openExclusions}>
          <ListFilter className="size-4" />
          {t("Exclusions")}
        </Button>
      </div>
      {groups.length === 0 && <p className="p-8 text-center text-gray-500">{t("By_Date_Empty")}</p>}
      {groups.map((group) => (
        <section key={group.key} className="flex flex-col gap-1">
          <h2
            className={`text-sm font-bold uppercase tracking-wide ${
              group.late ? "text-red-600 dark:text-red-400" : "text-gray-600 dark:text-gray-300"
            }`}
          >
            {group.title}
          </h2>
          {group.entries.map(({ task, board, collection, due }) => (
            <div key={task.id} className="rounded-md bg-gray-300 px-1 pb-1 dark:bg-blue-950">
              <TaskComp
                dbService={dbService}
                reload={reload}
                task={task}
                readOnly={isReadOnly(board)}
                contextMenuTask={contextMenuTask}
                editTask={editTask}
                tooltip={tooltip}
              />
              <p className="truncate pl-6 text-xs text-gray-600 dark:text-blue-300 pointer-coarse:pl-10">
                {due !== null && (group.key === "late" ? `${new Date(due).toLocaleDateString(i18n.language)} ` : "")}
                {due !== null && `${time.format(due)} · `}
                {board.name} › {collection.names}
              </p>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
});
