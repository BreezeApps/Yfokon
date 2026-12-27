import { Item, Menu } from "react-contexify";
import { useTranslation } from "react-i18next";
import type { Role } from "@/lib/sync/sharing";

/* The `ContextMenu` function is a React functional component that defines a context menu with
different options for boards, collections, and tasks. */
function ContextMenu({ roleOf, readOnly, isGuest, handleBoardItemClick, handleCollectionItemClick, handleTaskItemClick } : { roleOf: (boardId: number) => Role | "owner"; /** For the lists and tasks of the open board. */ readOnly: boolean; isGuest: boolean; handleBoardItemClick: (e: any) => void; handleCollectionItemClick: (e: any) => void, handleTaskItemClick: (e: any) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <Menu id={"board-menu"} animation="scale">
        <Item
          onClick={handleBoardItemClick}
          id="share"
          hidden={({ props }) => isGuest || roleOf(props?.boardId) !== "owner"}
        >
          {t("Share_Menu")}
        </Item>
        <Item
          onClick={handleBoardItemClick}
          id="edit"
          hidden={({ props }) => roleOf(props?.boardId) === "read"}
        >
          {t("Modify_the_Tab")}
        </Item>
        <Item
          onClick={handleBoardItemClick}
          id="delete"
          hidden={({ props }) => isGuest || roleOf(props?.boardId) !== "owner"}
        >
          {t("Delete_the_Tab")}
        </Item>
        <Item
          onClick={handleBoardItemClick}
          id="delete"
          hidden={({ props }) => isGuest || roleOf(props?.boardId) === "owner"}
        >
          {t("Share_Leave")}
        </Item>
        <Item onClick={handleBoardItemClick} id="print">
          {t("Print")}
        </Item>
      </Menu>
      <Menu id={"collection-menu"} animation="scale">
        <Item onClick={handleCollectionItemClick} id="edit" hidden={readOnly}>
          {t("Modify_the_List")}
        </Item>
        <Item onClick={handleCollectionItemClick} id="delete" hidden={readOnly}>
          {t("Delete_The_List")}
        </Item>
        <Item onClick={handleCollectionItemClick} id="print">
          {t("Print")}
        </Item>
      </Menu>
      <Menu id={"task-menu"} animation="scale">
        <Item onClick={handleTaskItemClick} id="edit">
          {t("Modify_the_Task")}
        </Item>
        <Item onClick={handleTaskItemClick} id="delete">
          {t("Delete_The_Task")}
        </Item>
      </Menu>
    </>
  );
}

export default ContextMenu;
