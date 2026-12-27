import { RefObject } from "react";
import { type Task } from "@/lib/types/Task";
import { Checkbox } from "./ui/checkbox";
import { type DataStore } from "@/lib/db/dataStore";
import { MenuButton } from "./MenuButton";
import { isTouchEvent } from "@/lib/platform";
import { type TaskTooltipHandle } from "./TaskTooltip";

export function TaskComp({
  dbService,
  reload,
  task,
  readOnly,
  contextMenuTask,
  editTask,
  tooltip,
}: {
  dbService: DataStore;
  reload: () => void;
  task: Task;
  readOnly: boolean;
  contextMenuTask: (e: React.MouseEvent, id: number) => void;
  editTask: (id: number) => void;
  tooltip: RefObject<TaskTooltipHandle | null>;
}) {
  return (
    <div
      id={"seven-step"}
      className={`${
        task.status === "done"
          ? "bg-gray-200 dark:bg-blue-950 text-slate-500 dark:text-blue-400"
          : "bg-gray-300 dark:bg-blue-950 text-slate-800 dark:text-white"
      } flex w-full h-6 pointer-coarse:h-11 items-center rounded-md transition-all hover:bg-slate-300 dark:hover:bg-blue-600 dark:focus:bg-blue-400 focus:bg-slate-100 dark:active:bg-blue-400 active:bg-slate-100`}
      onContextMenu={(e) => {
        // On touch screens, a long press drags the task
        if (isTouchEvent(e) || readOnly) {
          e.preventDefault();
          return;
        }
        tooltip.current?.hide();
        contextMenuTask(e, task.id);
      }}
      onClick={(e) => {
        // No hover on touch screens: a tap shows the details
        if (isTouchEvent(e)) editTask(task.id);
      }}
      style={{ userSelect: "none", cursor: "pointer" }}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse") {
          tooltip.current?.show(task, e.clientX, e.clientY);
        }
      }}
      onPointerLeave={() => tooltip.current?.hide()}
    >
      <Checkbox
        className="pointer-coarse:size-6 pointer-coarse:mx-1.5"
        onClick={(e) => e.stopPropagation()}
        disabled={readOnly}
        checked={task.status === "done"}
        onCheckedChange={async (checked) => {
          await dbService.setTaskStatus(
            task.id,
            checked === true ? "done" : "pending",
          );
          reload();
        }}
      />
      <span
        className="pl-2 truncate flex-1 text-left"
        style={{ userSelect: "none", cursor: "pointer" }}
      >
        {task.names}
      </span>
      {!readOnly && <MenuButton onOpen={(e) => contextMenuTask(e, task.id)} />}
    </div>
  );
}
