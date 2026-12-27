import "./App.css";
import { ConfigPage } from "./components/ConfigPage";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ListContainer } from "./components/ListContainer";
import { ModalForm } from "./components/Modal/ModalForm";
import { type DataStore } from "./lib/db/dataStore";
import ErrorBoundary from "./components/ErrorBondary";
import { Tabs } from "./components/Tab";
import { TaskTooltip, type TaskTooltipHandle } from "./components/TaskTooltip";
import { notifications } from "@platform/features";
import { useSync } from "@platform/sync";
import { confirm, message } from "@platform/system";
import { contextMenu, ItemParams } from "react-contexify";

import "react-contexify/dist/ReactContexify.css";
import { t } from "i18next";
import ContextMenu from "./components/contextMenu";
import { OnBoarding } from "./components/OnBoarding";
import { exportPdf } from "./lib/exportPdf";
import { type Board } from "./lib/types/Board";
import { ShareDialog } from "./components/ShareDialog";
import { useShares } from "./Hooks/useShares";
import { Button } from "./components/ui/button";

function displayBoardMenu(event: React.MouseEvent, boardId: number) {
  contextMenu.show({ id: "board-menu", props: { boardId }, event });
}

function displayCollectionMenu(event: React.MouseEvent, collection_id: number) {
  contextMenu.show({ id: "collection-menu", props: { collection_id }, event });
}

function displayTaskMenu(event: React.MouseEvent, task_id: number) {
  contextMenu.show({ id: "task-menu", props: { task_id }, event });
}

/**
 * The `App` function in this TypeScript React component manages the state and functionality for task
 * management, including handling board, collection, and task operations, displaying menus,
 * and managing modals and context menus.
 * @param e - The `App` component you provided is quite extensive and includes various functionalities
 * related to managing boards, collections, and tasks. The parameters passed to the `App` component are
 * as follows:
 * @param {number} boardId - The `boardId` parameter is used to identify a specific board within the
 * application. It is a number that represents the unique identifier of a board. This identifier is
 * used to perform operations related to that specific board, such as updating its information,
 * deleting it, or displaying its content.
 */
function App({
  dbService,
  reloadDb,
  currentBoard,
  setCurrentBoard,
}: {
  dbService: DataStore;
  reloadDb: () => Promise<void>;
  currentBoard: number;
  setCurrentBoard: (id: number) => void;
}) {
  const [showConfig, setShowConfig] = useState<boolean>(false);
  const [runBoarding, setRunBoarding] = useState<boolean>(false);
  const [reloadKey, setReloadKey] = useState<number>(0);
  const [showModal, setShowModal] = useState<boolean>(false);
  const [infoType, setInfoType] = useState<
    "board" | "collection" | "task" | null
  >(null);
  const [editInfo, setEditInfo] = useState<
    | {
        id: number;
        name: string;
        description?: string;
        status?: string;
        date?: Date | null;
        color?: string;
        collection_id?: string;
      }
    | undefined
  >(undefined);
  const [allBoards, setAllBoards] = useState<Board[]>([]);
  const [isEmpty, setIsEmpty] = useState<boolean>(false);
  const [sharedBoard, setSharedBoard] = useState<Board | null>(null);
  const tooltip = useRef<TaskTooltipHandle>(null);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);
  const sync = useSync(dbService, reload);
  const isGuest = sync.guestRole !== null;
  const { shareOf, roleOf, replace } = useShares(sync.sharing, sync.guestRole, allBoards);
  const openBoard = allBoards.find((board) => board.id === currentBoard);
  const readOnly = roleOf(openBoard) === "read";

  async function reloadDatabase() {
    await reloadDb();
    reload();
  }

  const handleCreateBoard = async (
    _type: "board" | "collection" | "task",
    name: string,
    _description?: string,
    _date?: Date | null,
    color?: string | null,
    _collection_id?: string,
    _id?: number,
  ) => {
    const id = await dbService.createBoard({
      id: 0,
      name: name,
      color: color || null,
    });
    setCurrentBoard(id);
    reload();
  };

  const handleModify = async (
    type: "board" | "collection" | "task",
    name: string,
    description?: string | undefined,
    date?: Date | null,
    color?: string | null,
    _collection_id?: string | undefined,
    id?: number | undefined,
  ) => {
    if (type === "board") {
      await dbService?.updateBoard({
        id: id === undefined ? 0 : id,
        name: name,
        color: color || null,
      });
    } else if (type === "collection") {
      await dbService?.updateCollection({
        id: id === undefined ? 0 : id,
        board_id: 0,
        names: name,
        color: color || null,
      });
    } else if (type === "task") {
      await dbService
        ?.getTaskById(id === undefined ? 0 : id)
        .then(async (task) => {
          await dbService.updateTask({
            id: id === undefined ? 0 : id,
            names: name,
            descriptions: description === undefined ? null : description,
            due_date: date ?? null,
            status: task?.status === undefined ? "pending" : task?.status,
            collection_id: 0,
            task_order: 0,
          });
        });
    }
    reload();
  };

  async function handleBoardItemClick({ id, props }: ItemParams<any, any>) {
    const boardId = props.boardId;
    if (id === "edit") {
      const board = allBoards.find((board) => board.id === boardId);
      setInfoType("board");
      setEditInfo({
        id: boardId,
        name: board?.name === undefined ? "" : board.name,
        color: board?.color ?? undefined,
      });
      setShowModal(true);
      // return (
      //   <ModalForm type="board" onCreate={handleModifyBoard} previousData={board} open={showModal} setOpen={setShowModal} />
      // )
      // setEditBoardInfo({ id: boardId, name: board?.name === undefined ? "" : board.name });
      // setShowModal(true);
    } else if (id === "share") {
      setSharedBoard(allBoards.find((board) => board.id === boardId) ?? null);
    } else if (id === "delete") {
      const board = allBoards.find((board) => board.id === boardId);
      const isMine = roleOf(board) === "owner";
      const nbOfBoards = allBoards.length;
      if (isMine && nbOfBoards <= 1) {
        message(t("Cant_Delete_Tab"));
        return;
      }
      const question = t("Are_Sure", { type: t("tab"), title: board?.name });
      const deleteConfirm = await confirm(
        !isMine
          ? t("Share_Leave_Confirm", { name: board?.name })
          : shareOf(board)?.members.length
            ? `${question} ${t("Share_Delete_For_All")}`
            : question,
      );
      if (deleteConfirm) {
        await dbService?.removeBoard(boardId);
        reload();
      }
    } else if (id === "print") {
      const board = await dbService.getBoardById(boardId);
      const boardName = board?.name ?? "";
      await exportPdf(`${t("PdfTab")}_${boardName}`, async () => {
        const [{ BoardPDF }, collections, tasks] = await Promise.all([
          import("./components/pdf/Board"),
          dbService.getCollectionsByBoard(boardId),
          dbService.getTasksByBoard(boardId),
        ]);
        return BoardPDF({ boardName, collections, tasks });
      });
    }
  }

  async function handleCollectionItemClick({
    id,
    props,
  }: ItemParams<any, any>) {
    const collection_id = props.collection_id;
    if (id === "edit") {
      const collection = await dbService?.getCollectionById(collection_id);
      setInfoType("collection");
      setEditInfo({
        id: collection_id,
        name: collection?.names === undefined ? "" : collection.names,
        color: collection?.color ?? undefined,
      });
      setShowModal(true);
    } else if (id === "delete") {
      const deleteConfirm = await confirm(
        t("Are_Sure", {
          type: t("list"),
          title: await dbService
            ?.getCollectionById(collection_id)
            .then((collection) => collection?.names),
        }),
      );
      if (deleteConfirm) {
        await dbService?.removeCollection(collection_id);
        reload();
      }
    } else if (id === "print") {
      const collection = await dbService.getCollectionById(collection_id);
      const collectionName = collection?.names ?? "";
      await exportPdf(`${t("PdfList")}_${collectionName}`, async () => {
        const [{ CollectionPDF }, tasks] = await Promise.all([
          import("./components/pdf/Collection"),
          dbService.getTasksByCollection(collection_id),
        ]);
        return CollectionPDF({ collectionName, tasks });
      });
    }
  }

  const editTask = useCallback(
    async (task_id: number) => {
      const task = await dbService?.getTaskById(task_id);
      setInfoType("task");
      setEditInfo({
        id: task_id,
        name:
          task?.names === null
            ? ""
            : task?.names === undefined
              ? ""
              : task?.names,
        description:
          task?.descriptions === null
            ? ""
            : task?.descriptions === undefined
              ? ""
              : task?.descriptions,
        status:
          task?.status === null
            ? ""
            : task?.status === undefined
              ? ""
              : task?.status,
        date: task?.due_date ?? null,
        collection_id:
          task?.collection_id === undefined
            ? "0"
            : task?.collection_id.toString(),
      });
      setShowModal(true);
    },
    [dbService],
  );

  async function handleTaskItemClick({ id, props }: ItemParams<any, any>) {
    const task_id = props.task_id;
    if (id === "edit") {
      await editTask(task_id);
    } else if (id === "delete") {
      const deleteConfirm = await confirm(
        t("Are_Sure", {
          type: t("task"),
          title: await dbService
            ?.getTaskById(task_id)
            .then((task) => task?.names),
        }),
      );
      if (deleteConfirm) {
        await dbService?.removeTask(task_id);
        reload();
      }
    }
  }

  useEffect(() => {
    async function handleNotificationPermission() {
      if (await notifications?.areEnabled()) await notifications?.askPermission();
    }
    async function startOnBoarding() {
      setRunBoarding((await dbService.getOptionByKey("firstStart")) === "true");
    }
    startOnBoarding();
    handleNotificationPermission();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadBoards = async () => {
      const boards = await dbService.getAllBoards();
      if (cancelled) return;
      setAllBoards(boards);
      setIsEmpty(boards.length === 0);
      // The current board may have been deleted, or belong to another database
      if (boards.length > 0 && !boards.some(({ id }) => id === currentBoard)) {
        setCurrentBoard(boards[0].id);
      }
    };
    loadBoards();
    return () => {
      cancelled = true;
    };
  }, [dbService, reloadKey]);

  // Every change to the tasks or the settings goes through reload()
  useEffect(() => {
    notifications?.update(dbService);
  }, [dbService, reloadKey]);

  useEffect(() => notifications?.watch(dbService), [dbService]);

  return (
    <div className="flex flex-col w-full h-full bg-gray-100 dark:bg-gray-900 top-0 absolute">
      <OnBoarding
        dbService={dbService}
        run={runBoarding}
        setRun={setRunBoarding}
      />
      <ErrorBoundary>
        <ConfigPage
          reloadDb={reloadDatabase}
          dbService={dbService}
          show={showConfig}
          setShow={setShowConfig}
          onSaved={reload}
          syncSettings={sync.settings}
        />
        {/* <CalendarPage
          show={showCalendar}
          setShow={setShowCalendar}
          events={events}
        /> */}
      </ErrorBoundary>
      <div
        id="one-step"
        className="shrink-0 flex w-full justify-between pt-4 pointer-coarse:pt-1 text-center bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-white"
      >
        <Tabs
          dbService={dbService}
          currentBoard={currentBoard}
          allBoards={allBoards}
          reload={reload}
          setCurrentBoard={setCurrentBoard}
          handleCreateBoard={handleCreateBoard}
          contextMenu={displayBoardMenu}
          setShowConfig={setShowConfig}
          isShared={(board) => shareOf(board) !== undefined}
          readOnly={readOnly}
          isGuest={isGuest}
        />
      </div>
      {sync.banner(() => setShowConfig(true))}
      <ModalForm
        type={infoType === null ? "task" : infoType}
        onCreate={handleModify}
        previousData={editInfo}
        open={showModal}
        setOpen={setShowModal}
        readOnly={readOnly && infoType !== "board"}
      />
      <ShareDialog
        board={sharedBoard}
        share={shareOf(sharedBoard ?? undefined)}
        sharing={sync.sharing}
        onChange={replace}
        onClose={() => setSharedBoard(null)}
        openSettings={() => setShowConfig(true)}
      />
      <div className="flex-1 min-h-0 overflow-auto dark:bg-gray-900 text-gray-900 dark:text-white">
        {isEmpty && !isGuest && (
          <div className="flex flex-col items-center gap-4 p-12 text-center">
            <p className="text-lg">{t("No_Tab")}</p>
            <Button
              onClick={() => handleCreateBoard("board", t("First_Tab"))}
            >
              {t("Create_First_Tab")}
            </Button>
          </div>
        )}
        <ListContainer
          dbService={dbService}
          board={openBoard}
          readOnly={readOnly}
          reloadKey={reloadKey}
          reload={reload}
          contextMenuCollection={displayCollectionMenu}
          contextMenuTask={displayTaskMenu}
          editTask={editTask}
          tooltip={tooltip}
        />
      </div>
      <TaskTooltip ref={tooltip} />
      <ContextMenu
        roleOf={(boardId) => roleOf(allBoards.find((board) => board.id === boardId))}
        readOnly={readOnly}
        isGuest={isGuest}
        handleBoardItemClick={handleBoardItemClick}
        handleCollectionItemClick={handleCollectionItemClick}
        handleTaskItemClick={handleTaskItemClick}
      />
      {/* <img
        src="/CC_BY-NC-SA.png"
        alt="Creative Commons BY-NC-SA"
        className="absolute bottom-0 right-0 z-50"
        width="100"
      /> */}
    </div>
  );
}

export default App;
