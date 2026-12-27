import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { DateTimePicker } from "../ui/datetimepicker";
import { useBackButton } from "@/Hooks/useBackButton";
import { isMobile } from "@/lib/platform";
import { Add, PenAlt, Plus } from "@getpapillon/papicons";

type ModalFormProps = {
  type: "task" | "collection" | "board";
  collectionId?: string;
  onCreate: (
    type: "board" | "collection" | "task",
    name: string,
    description?: string,
    date?: Date | null,
    color?: string,
    collection_id?: string,
    id?: number
  ) => void;
  previousData?: {
    id: number;
    name: string;
    description?: string;
    status?: string;
    date?: Date | null;
    color?: string;
    collection_id?: string;
  };
  open?: boolean;
  setOpen?: (open: boolean) => void;
  id?: string;
  classname?: string;
  /** Only shows the details. */
  readOnly?: boolean;
};

/* The above code is a React component for a modal form. It is used to create or modify
items such as tasks, lists, or tabs within a collection. */
export function ModalForm({
  type,
  collectionId,
  onCreate,
  previousData,
  open,
  setOpen,
  id,
  classname,
  readOnly = false,
}: ModalFormProps) {
  const { t } = useTranslation();
  const [innerOpen, setInnerOpen] = useState(false);
  const isOpen = open ?? innerOpen;
  const changeOpen = setOpen ?? setInnerOpen;
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [date, setDate] = useState<Date | null>(null);
  const [color, setColor] = useState<string | undefined>(undefined);

  useBackButton(isOpen, () => changeOpen(false));

  useEffect(() => {
    if (previousData) {
      setName(previousData.name);
      setDescription(
        previousData.description === undefined ? "" : previousData.description
      );
      setDate(
        previousData.date ? new Date(previousData.date) : null
      );
      setColor(previousData.color);
    }
  }, [previousData]);

  const handleSubmit = () => {
    if (!name) return;
    onCreate(
      type,
      name,
      description,
      date,
      color,
      collectionId,
      previousData?.id
    );
    setName("");
    setDescription("");
    setDate(null);
    setColor(undefined);
  };

  const finalClassname = `${
    type === "board"
      ? "bg-[#F0F0F0] dark:bg-gray-800"
      : type !== "task"
      ? "text-gray-800 px-1 rounded float-left inline pointer-coarse:p-2.5"
      : previousData !== undefined
      ? "inline-block ml-auto place-items-center rounded-md border border-transparent text-center text-sm transition-all text-slate-600 hover:bg-slate-200 focus:bg-slate-200 active:bg-slate-200 disabled:pointer-events-none disabled:opacity-50 disabled:shadow-none"
      : "text-gray-800 py-0.5 px-1 rounded float-left inline pointer-coarse:p-2.5"
  }`;

  return (
    <Dialog.Root open={isOpen} onOpenChange={changeOpen}>
      {open === undefined ? (
        <Dialog.Trigger id={id !== undefined ? id : ""} className={classname}>
          <Tooltip>
            <TooltipTrigger
              className={finalClassname}
              style={
                type === "board"
                  ? {
                      display: "inline-block",
                      float: "left",
                      height: isMobile ? "44px" : "34px",
                      textAlign: "center",
                      lineHeight: "22px",
                      padding: "0 8px 0 8px",
                      margin: "1px 0px 0px 0px",
                      border: "1px solid gray",
                      borderBottom: "1px solid gray",
                      borderTopLeftRadius: "6px",
                      borderTopRightRadius: "6px",
                      cursor: "pointer",
                    }
                  : undefined
              }
            >
              {previousData !== undefined ? (<PenAlt />) : type === "task" ? (<Plus className="dark:invert" />) : type === "collection" ? (<Plus className="dark:invert" />) : (<Add />)}
            </TooltipTrigger>
            <TooltipContent>
              <p>
                {t(
                  type === "board"
                    ? "Add_a_Tab"
                    : type === "collection"
                    ? "Add_a_List"
                    : type === "task"
                    ? "Add_a_Task"
                    : "Error"
                )}
              </p>
            </TooltipContent>
          </Tooltip>
          {/*t(
            type === "task"
              ? "Add_a_Task"
              : type === "collection"
              ? "Add_a_List"
              : "Add_a_Tab"
          )*/}
        </Dialog.Trigger>
      ) : (
        ""
      )}
      <Dialog.Portal>
        <Dialog.Overlay className={`fixed inset-0 bg-black/50`} />
        <Dialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            // On mobile, do not pop up the keyboard just to look at an item
            if (isMobile && previousData) e.preventDefault();
          }}
          className="fixed top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-800 p-4 sm:p-6 rounded-lg shadow-lg max-h-[calc(100dvh-1rem)] overflow-y-auto w-[calc(100%-2rem)] sm:max-w-lg"
        >
          <Dialog.Title className="text-lg font-bold">
            {readOnly
              ? name
              : t(
                  previousData !== undefined
                    ? type === "task"
                      ? "Modify_a_Task"
                      : type === "collection"
                      ? "Modify_a_List"
                      : "Modify_a_Tab"
                    : type === "task"
                    ? "Add_a_Task"
                    : type === "collection"
                    ? "Add_a_List"
                    : "Add_a_Tab"
                )}
          </Dialog.Title>

          <fieldset disabled={readOnly} className="contents">
            <div className="mt-4">
              <Label className="mb-2">{t("Name")}</Label>
              <Input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full"
              />
            </div>
            {type === "task" && (
              <div className="mt-4">
                <Label className="mb-2">{t("Description")}</Label>
                <Textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full"
                />
              </div>
            )}
            {type === "task" && (
              <div className="mt-4">
                <Label className="mb-2">{t("Date")}</Label>
                <DateTimePicker value={date} onChange={setDate} />
                {date && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setDate(null)}
                  >
                    {t("Clear_Date")}
                  </Button>
                )}
              </div>
            )}

            {type !== "task" && (
              <div className="mt-4">
                <Label className="mb-2">{t("Color")}</Label>
                <Input
                  type="color"
                  value={color ? color : "#000000"}
                  onChange={(e) => setColor(e.target.value)}
                  className="w-full h-10"
                />
              </div>
            )}
          </fieldset>

          <div className="mt-6 flex flex-col sm:flex-row justify-end gap-2">
            <Dialog.Close asChild>
              <Button variant={"secondary"} className="w-full sm:w-auto">{t(readOnly ? "Share_Close" : "Cancel")}</Button>
            </Dialog.Close>
            {!readOnly && (
              <Dialog.Close asChild>
                <Button onClick={handleSubmit} className="w-full sm:w-auto">
                  {t(
                    previousData !== undefined
                      ? type === "task"
                        ? "Modify_the_Task"
                        : type === "collection"
                        ? "Modify_the_List"
                        : "Modify_the_Tab"
                      : type === "task"
                      ? "Add_a_Task"
                      : type === "collection"
                      ? "Add_a_List"
                      : "Add_a_Tab"
                  )}
                </Button>
              </Dialog.Close>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
