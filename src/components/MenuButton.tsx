import { EllipsisVertical } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

/** Opens a context menu on touch screens, where there is no right click. Hidden with a mouse. */
export function MenuButton({
  onOpen,
  className,
}: {
  onOpen: (e: React.MouseEvent) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-label={t("Menu")}
      className={cn(
        "hidden pointer-coarse:flex size-11 shrink-0 items-center justify-center",
        className,
      )}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(e);
      }}
    >
      <EllipsisVertical className="size-5" />
    </button>
  );
}
