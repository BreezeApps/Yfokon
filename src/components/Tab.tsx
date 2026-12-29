import { ModalForm } from "./Modal/ModalForm";
import { type DataStore } from "../lib/db/dataStore";
import { Board } from "@/lib/types/Board";
import { isMobile } from "@/lib/platform";
import { MenuButton } from "./MenuButton";
import { getTextColor } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { t } from "i18next";
import { CalendarDays, Users } from "lucide-react";
import { Gears } from "@getpapillon/papicons"

type props = {
  dbService: DataStore;
  allBoards: Board[];
  currentBoard: number;
  setCurrentBoard: (id: number) => void;
  handleCreateBoard: (
    _type: "board" | "collection" | "task",
    name: string,
    _description?: string,
    _date?: Date | null,
    color?: string,
    _collection_id?: string,
    _id?: number,
  ) => void;
  reload: () => void;
  contextMenu: (e: React.MouseEvent, boardId: number) => void;
  setShowConfig: (show: boolean) => void;
  isShared: (board: Board) => boolean;
  readOnly: boolean;
  isGuest: boolean;
  byDate: boolean;
  openByDate: () => void;
};

export function Tabs({
  dbService,
  allBoards,
  currentBoard,
  setCurrentBoard,
  handleCreateBoard,
  contextMenu,
  setShowConfig,
  reload,
  isShared,
  readOnly,
  isGuest,
  byDate,
  openByDate,
}: props) {
  const handleCreateCollection = async (
    _type: "board" | "collection" | "task",
    name: string,
    _description?: string,
    _date?: Date | null,
    color?: string,
    _collection_id?: string,
    _id?: number,
  ) => {
    await dbService.createCollection({
      board_id: currentBoard,
      names: name,
      color: color === undefined ? null : color,
      id: 0,
    });
    reload();
  };

  return (
    <>
      <div className="flex items-center justify-between w-full min-w-0">
        <div className="flex items-center flex-1 overflow-hidden">
          <div className="flex flex-1 overflow-x-auto">
            <div
              role="button"
              tabIndex={0}
              aria-label={t("By_Date")}
              aria-pressed={byDate}
              onClick={openByDate}
              onKeyDown={(e) => {
                if (e.key === "Enter" && e.target === e.currentTarget) openByDate();
              }}
              className="flex shrink-0 items-center justify-center gap-1.5"
              style={{
                height: isMobile ? "44px" : "34px",
                padding: "0 10px",
                margin: "1px 0 0 0",
                border: "1px solid gray",
                borderBottom: byDate
                  ? "0px solid var(--color-gray-800)"
                  : "1px solid var(--color-gray-950)",
                borderTopLeftRadius: "6px",
                borderTopRightRadius: "6px",
                cursor: "pointer",
                background: byDate ? "var(--color-gray-700)" : "var(--color-gray-900)",
                color: "white",
                whiteSpace: "nowrap",
                fontSize: window.innerWidth < 768 ? "0.75rem" : "1rem",
              }}
            >
              <CalendarDays className="size-4 shrink-0" />
              {window.innerWidth >= 768 && <span>{t("By_Date")}</span>}
            </div>
            {allBoards.map((board, index) => (
                <div
                  role="button"
                  tabIndex={0}
                  key={board.id}
                  id={index === 0 ? "two_one-step" : undefined}
                  onContextMenu={(e) => contextMenu(e, board.id)}
                  onClick={() => setCurrentBoard(board.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && e.target === e.currentTarget) {
                      setCurrentBoard(board.id);
                    }
                  }}
                  className="flex items-center justify-center"
                  style={{
                    height: isMobile ? "44px" : "34px",
                    minWidth: window.innerWidth < 768 ? "60px" : "80px",
                    maxWidth: isMobile ? "80vw" : "25rem",
                    flex: isMobile ? "1 0 auto" : "1 1 auto",
                    textAlign: "center",
                    lineHeight: "22px",
                    padding: "0 6px",
                    margin: "1px 0 0 0",
                    border: "1px solid gray",
                    borderBottom:
                      !byDate && currentBoard === board.id
                        ? "0px solid var(--color-gray-800)"
                        : "1px solid var(--color-gray-950)",
                    borderTopLeftRadius: "6px",
                    borderTopRightRadius: "6px",
                    cursor: "pointer",
                    background: board.color || "var(--color-gray-900)",
                    color: getTextColor(board.color || "#101828"),
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    fontSize: window.innerWidth < 768 ? "0.75rem" : "1rem",
                  }}
                >
                  {isShared(board) && (
                    <Users className="mr-1.5 size-4 shrink-0" role="img" aria-label={t("Share_Shared")} />
                  )}
                  <span className="truncate">{board.name}</span>
                  {!byDate && currentBoard === board.id ? (
                    <>
                    {!readOnly && (
                      <ModalForm
                        id="three-step"
                        type="collection"
                        onCreate={handleCreateCollection}
                        classname="pl-6 pointer-coarse:pl-1"
                      />
                    )}
                    <MenuButton onOpen={(e) => contextMenu(e, board.id)} />
                    </>
                  ) : (
                    ""
                  )}
                </div>
              ))}
            {!isGuest && (
              <ModalForm
                id="two-step"
                type="board"
                onCreate={handleCreateBoard}
              />
            )}
          </div>
        </div>
      </div>

      <Tooltip>
        <TooltipTrigger
          className="flex h-7 w-7 pointer-coarse:size-11 pointer-coarse:items-center pointer-coarse:justify-center shrink-0 cursor-pointer flex-row-reverse justify-self-end"
          onClick={() => {
            setShowConfig(true);
          }}
        >
          <Gears size={35} />
        </TooltipTrigger>
        <TooltipContent>
          <p>{t("app_config")}</p>
        </TooltipContent>
      </Tooltip>
    </>
  );
}
