import { Ref, useImperativeHandle, useState } from "react";
import { useTranslation } from "react-i18next";
import { type Task } from "@/lib/types/Task";
import { getDate, getRelativeTime } from "@/lib/i18n";

export type TaskTooltipHandle = {
  show: (task: Task, x: number, y: number) => void;
  hide: () => void;
};

/**
 * Bubble showing the details of the hovered task. It holds its own state, driven through its ref, so
 * that following the mouse does not re-render the rest of the app.
 */
export function TaskTooltip({ ref }: { ref: Ref<TaskTooltipHandle> }) {
  const { t } = useTranslation();
  const [hovered, setHovered] = useState<{
    task: Task;
    x: number;
    y: number;
  } | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      show: (task, x, y) => setHovered({ task, x, y }),
      hide: () => setHovered(null),
    }),
    [],
  );

  if (!hovered) return null;
  const { task, x, y } = hovered;

  return (
    <div
      className="p-2 rounded-lg bg-[#cecece] dark:bg-gray-600 text-xs sm:text-sm shadow-lg wrap-break-word whitespace-normal pointer-events-none"
      style={{
        position: "absolute",
        left: x + 12,
        top: y + 12,
        maxWidth: "60vw",
        zIndex: 50,
      }}
    >
      <p>
        <strong>{t("Name")} :</strong> <br />
        {task.names}
      </p>
      {task.descriptions && (
        <p>
          <strong>{t("Description")} :</strong> <br />
          {task.descriptions}
        </p>
      )}
      <p>
        <strong>{t("Duedate")} :</strong>
        <br />
        {task.due_date
          ? `${getRelativeTime(task.due_date)} (${getDate(task.due_date)})`
          : t("NoDue")}
      </p>
    </div>
  );
}
