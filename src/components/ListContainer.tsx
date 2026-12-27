import { memo, RefObject, useEffect, useState } from "react";
import { type DataStore } from "../lib/db/dataStore";
import { ModalForm } from "./Modal/ModalForm";
import { ReactSortable } from "react-sortablejs";
import { Board } from "@/lib/types/Board";
import { Collection } from "@/lib/types/Collection";
import { setDragging } from "@/lib/dragging";
import { isMobile } from "@/lib/platform";
import { getTextColor } from "@/lib/utils";
import { MenuButton } from "./MenuButton";
import { TaskComp } from "./TaskComp";
import { Task } from "@/lib/types/Task";
import { type TaskTooltipHandle } from "./TaskTooltip";

/**
 * The ListContainer component manages the display and interaction of collections
 * and tasks within a board, allowing for tasks to be created, updated, and marked as done.
 */
export const ListContainer = memo(function ListContainer({
  dbService,
  board,
  readOnly,
  reloadKey,
  reload,
  contextMenuCollection,
  contextMenuTask,
  editTask,
  tooltip,
}: {
  dbService: DataStore;
  board: Board | undefined;
  readOnly: boolean;
  reloadKey: number;
  reload: () => void;
  contextMenuCollection: (e: React.MouseEvent, id: number) => void;
  contextMenuTask: (e: React.MouseEvent, id: number) => void;
  editTask: (id: number) => void;
  tooltip: RefObject<TaskTooltipHandle | null>;
}) {
  const [collections, setCollections] = useState<Collection[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const boardId = board?.id;

  useEffect(() => {
    if (boardId === undefined) return;
    // Ignore the result if another load started in the meantime
    let cancelled = false;
    const loadBoard = async () => {
      try {
        const [collections, tasks] = await Promise.all([
          dbService.getCollectionsByBoard(boardId),
          dbService.getTasksByBoard(boardId),
        ]);
        if (cancelled) return;
        setCollections(collections);
        setTasks(tasks);
      } catch (error) {
        if (cancelled) return;
        console.error("Erreur lors du chargement de l'onglet :", error);
        alert("Erreur : " + error);
      }
    };
    loadBoard();
    return () => {
      cancelled = true;
    };
  }, [dbService, boardId, reloadKey]);

  const handleSetList = async (
    collectionId: number,
    list: Task[],
    newList: Task[],
  ) => {
    // ReactSortable also calls this when mounting and on every click: only handle real moves
    if (
      list.length === newList.length &&
      list.every((task, i) => task.id === newList[i].id)
    ) {
      return;
    }
    const moved = newList
      .map((task, i) => ({ ...task, collection_id: collectionId, task_order: i }))
      .filter(
        (_, i) =>
          newList[i].task_order !== i ||
          newList[i].collection_id !== collectionId,
      );
    setTasks((prev) => [
      ...prev.filter((task) => task.collection_id !== collectionId),
      ...newList.map((task, i) => ({
        ...task,
        collection_id: collectionId,
        task_order: i,
      })),
    ]);
    try {
      await dbService.updateTasksOrder(collectionId, moved);
    } catch (error) {
      console.error("Erreur lors du déplacement :", error);
      reload();
    }
  };

  const handleCreateTask = async (
    _type: "board" | "collection" | "task",
    name: string,
    description?: string,
    date?: Date | null,
    _color?: string,
    collection_id?: string,
  ) => {
    if (collection_id !== undefined) {
      const siblings = await dbService.getTasksByCollection(
        parseInt(collection_id),
      );
      const lastTask = siblings[siblings.length - 1];
      await dbService.createTask({
        collection_id: parseInt(collection_id),
        task_order: lastTask ? lastTask.task_order + 1 : 0,
        names: name,
        descriptions: description === undefined ? null : description,
        due_date: date ?? null,
        id: 0,
        status: "pending",
      });
      reload();
    } else {
      alert("Une erreur ses produite");
    }
  };

  return (
    <div
      style={{ background: board?.color || "" }}
      className="h-fit min-h-full"
    >
      <div className="p-4 sm:p-6 sm:pt-2 sm:pl-12 h-fit overflow-x-auto">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 min-w-fit">
          {Array.isArray(collections) &&
            collections
              .filter((collection) => collection.board_id === boardId)
              .map((collection) => {
                const list = Array.isArray(tasks)
                  ? tasks.filter((task) => task.collection_id === collection.id)
                  : [];
                return (
                  <div
                    id="five-step"
                    key={collection?.id}
                    className="relative flex flex-col rounded-lg bg-gray-300 dark:bg-blue-950 shadow-sm border border-slate-400 dark:border-blue-700 min-w-50 sm:min-w-60 gap-1 p-1.5 h-fit"
                  >
                    <h3
                      onContextMenu={(e) => {
                        contextMenuCollection(e, collection.id);
                      }}
                      className={`flex items-center justify-center rounded capitalize text-center p-2 pointer-coarse:py-0 pointer-coarse:pr-0 font-bold ${
                        !collection.color
                          ? "bg-[#d1d5dc] dark:bg-blue-900"
                          : ""
                      }`}
                      style={{
                        backgroundColor: collection.color || undefined,
                        color: collection.color
                          ? getTextColor(collection.color)
                          : undefined,
                      }}
                    >
                      <span className="pr-4 text-2xl min-w-0 break-words pointer-coarse:flex-1 pointer-coarse:text-left">
                        {collection?.names}
                      </span>
                      {!readOnly && (
                        <ModalForm
                          type="task"
                          collectionId={collection?.id.toString()}
                          onCreate={handleCreateTask}
                        />
                      )}
                      <MenuButton
                        onOpen={(e) => contextMenuCollection(e, collection.id)}
                      />
                    </h3>
                    <ReactSortable
                      list={list}
                      setList={(newList) =>
                        handleSetList(
                          collection.id,
                          list,
                          newList,
                        )
                      }
                      style={{ userSelect: "none", cursor: "pointer" }}
                      group="shared"
                      disabled={readOnly}
                      onStart={() => setDragging(true)}
                      onEnd={() => setDragging(false)}
                      animation={200}
                      delay={isMobile ? 250 : 100}
                      touchStartThreshold={8}
                      forceFallback={true}
                    >
                      {Array.isArray(list) &&
                        list.map((task) => (
                          <TaskComp
                            key={task.id}
                            dbService={dbService}
                            reload={reload}
                            task={task}
                            readOnly={readOnly}
                            contextMenuTask={contextMenuTask}
                            editTask={editTask}
                            tooltip={tooltip}
                          />
                        ))}
                    </ReactSortable>
                  </div>
                );
              })}
        </div>
      </div>
    </div>
  );
});
