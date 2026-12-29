import * as Dialog from "@radix-ui/react-dialog";
import { Info } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBackButton } from "@/Hooks/useBackButton";
import { ApiFailure } from "@/lib/sync/api";
import type { Access, Role, Share, SharingActions } from "@/lib/sync/sharing";
import { type Board } from "@/lib/types/Board";
import { Failure } from "./SyncSettings";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

const SEARCH_MIN = 3;
const SEARCH_DELAY = 250;

function Choice<T extends string>({
  label,
  values,
  value,
  onChange,
  disabled,
}: {
  label: string;
  values: readonly T[];
  value: T;
  onChange: (value: T) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Select value={value} onValueChange={(next) => onChange(next as T)} disabled={disabled}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {values.map((item) => (
          <SelectItem key={item} value={item}>
            {t(`Share_${item}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const ROLES = ["read", "edit"] as const;
const ACCESSES = ["account", "public"] as const;

function Heading({ id, title, info, help }: { id: string; title: string; info: string; help: string }) {
  const [open, setOpen] = useState(false);
  const helpId = useId();
  return (
    <>
      <h3 id={id} className="flex items-center gap-2 font-semibold">
        {title}
        <button
          type="button"
          aria-label={info}
          title={info}
          aria-expanded={open}
          aria-controls={helpId}
          onClick={() => setOpen(!open)}
          className="rounded-full text-gray-500 hover:text-gray-900 focus-visible:outline-2 dark:text-gray-400 dark:hover:text-white"
        >
          <Info className="size-4" aria-hidden />
        </button>
      </h3>
      <p id={helpId} hidden={!open} className="text-sm text-gray-600 dark:text-gray-400">
        {help}
      </p>
    </>
  );
}

function Subtitle({ children }: { children: ReactNode }) {
  return <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300">{children}</h4>;
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-gray-600 dark:text-gray-400">{children}</p>;
}

function rowClass(selected: boolean) {
  return `flex flex-wrap items-center gap-2 rounded-md border p-2 ${
    selected ? "border-blue-500 bg-blue-50 dark:bg-blue-950" : "border-transparent"
  }`;
}

function UserSearch({
  sharing,
  taken,
  busy,
  onPick,
}: {
  sharing: SharingActions;
  taken: string[];
  busy: boolean;
  onPick: (email: string, role: Role) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState("");
  const [role, setRole] = useState<Role>("edit");
  const [found, setFound] = useState<string[] | null>(null);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const listId = useId();
  const query = typed.trim();
  const ready = query.length >= SEARCH_MIN;
  const choices = (found ?? []).filter((email) => !taken.includes(email));

  useEffect(() => {
    setFound(null);
    setActive(0);
    if (query.length < SEARCH_MIN) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const emails = await sharing.searchUsers(query);
        if (!stale) setFound(emails);
      } catch (e) {
        console.warn("Failed to search for users:", e);
        if (!stale) setFound([]);
      }
    }, SEARCH_DELAY);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query, sharing]);

  async function pick(email: string) {
    if (busy) return;
    if (await onPick(email, role)) {
      setTyped("");
      setOpen(false);
    }
  }

  const expanded = open && query.length > 0;
  let status: string | null = null;
  if (!ready) status = t("Share_Search_Hint");
  else if (found === null) status = t("Share_Searching");
  else if (choices.length === 0) status = t("Share_No_User");

  return (
    <div className="space-y-2">
      <Label htmlFor="share-search">{t("Share_Search")}</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="share-search"
          type="search"
          role="combobox"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-expanded={expanded}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={expanded && choices[active] ? `${listId}-${active}` : undefined}
          className="min-w-0 flex-[1_1_14rem]"
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setOpen(true);
              if (choices.length === 0) return;
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActive((active + step + choices.length) % choices.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (expanded && choices[active]) pick(choices[active]);
            } else if (e.key === "Escape" && expanded) {
              setOpen(false);
            }
          }}
        />
        <Choice label={t("Share_Rights")} values={ROLES} value={role} onChange={setRole} disabled={busy} />
      </div>
      {expanded && (
        <div className="rounded-md border border-gray-300 dark:border-gray-600">
          <ul id={listId} role="listbox" aria-label={t("Share_Search")}>
            {choices.map((email, index) => (
              <li
                key={email}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                className={`cursor-pointer px-3 py-2 break-all ${
                  index === active ? "bg-gray-100 dark:bg-gray-700" : ""
                }`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => pick(email)}
              >
                {email}
              </li>
            ))}
          </ul>
          {status && (
            <p role="status" className="px-3 py-2 text-sm text-gray-600 dark:text-gray-400">
              {status}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Content({
  boardUid,
  share,
  sharing,
  onChange,
}: {
  boardUid: string;
  share: Share | undefined;
  sharing: SharingActions;
  onChange: (share: Share) => void;
}) {
  const { t } = useTranslation();
  const members = share?.members ?? [];
  const links = share?.links ?? [];
  const [access, setAccess] = useState<Access>("account");
  const [linkRole, setLinkRole] = useState<Role>("read");
  const [chosenMember, setChosenMember] = useState<string | null>(null);
  const [chosenLink, setChosenLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ part: "people" | "link"; reason: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const member = members.find(({ email }) => email === chosenMember);
  const link = links.find(({ token }) => token === chosenLink);

  async function run(part: "people" | "link", action: () => Promise<Share>): Promise<boolean> {
    setBusy(true);
    setFailure(null);
    setCopied(null);
    try {
      onChange(await action());
      return true;
    } catch (e) {
      if (!(e instanceof ApiFailure)) console.error("Failed to share:", e);
      setFailure({ part, reason: e instanceof ApiFailure ? e.reason : "server" });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function copy(token: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(token);
    } catch (e) {
      console.warn("Failed to copy the link:", e);
    }
  }

  return (
    <div className="mt-4 space-y-6">
      <section className="space-y-3" aria-labelledby="share-people">
        <Heading id="share-people" title={t("Share_People")} info={t("Share_Who_Info")} help={t("Share_Who")} />
        <UserSearch
          sharing={sharing}
          taken={members.map(({ email }) => email)}
          busy={busy}
          onPick={(email, role) => run("people", () => sharing.setMember(boardUid, email, role))}
        />
        <Failure reason={failure?.part === "people" ? failure.reason : null} />
        <div
          role="radiogroup"
          aria-labelledby="share-allowed"
          className="space-y-2 border-t border-gray-200 pt-3 dark:border-gray-700"
        >
          <Subtitle>
            <span id="share-allowed">{t("Share_Allowed")}</span>
          </Subtitle>
          {members.length === 0 && <Empty>{t("Share_No_Members")}</Empty>}
          {members.map((item) => (
            <div key={item.email} className={rowClass(item.email === member?.email)}>
              <label className="flex min-w-0 flex-[1_1_12rem] cursor-pointer items-start gap-2">
                <input
                  type="radio"
                  name="share-member"
                  className="mt-1"
                  checked={item.email === member?.email}
                  onChange={() => setChosenMember(item.email)}
                />
                <span className="min-w-0 break-words">
                  {item.email}
                  {item.pending && (
                    <span className="block text-sm text-gray-600 dark:text-gray-400">
                      {t("Share_Pending")}
                    </span>
                  )}
                </span>
              </label>
              <Choice
                label={`${t("Share_Rights")} ${item.email}`}
                values={ROLES}
                value={item.role}
                disabled={busy}
                onChange={(next) => run("people", () => sharing.setMember(boardUid, item.email, next))}
              />
            </div>
          ))}
          {members.length > 0 && (
            <Button
              type="button"
              variant="outline"
              disabled={busy || !member}
              onClick={async () => {
                if (member && (await run("people", () => sharing.setMember(boardUid, member.email, null))))
                  setChosenMember(null);
              }}
            >
              {t("Sync_Revoke")}
            </Button>
          )}
        </div>
      </section>

      <section
        className="space-y-3 border-t border-gray-200 pt-6 dark:border-gray-700"
        aria-labelledby="share-link"
      >
        <Heading
          id="share-link"
          title={t("Share_Link")}
          info={t("Share_Link_Info")}
          help={t("Share_Link_Help")}
        />
        <div className="flex flex-wrap gap-2">
          <Choice label={t("Share_Access")} values={ACCESSES} value={access} disabled={busy} onChange={setAccess} />
          <Choice label={t("Share_Rights")} values={ROLES} value={linkRole} disabled={busy} onChange={setLinkRole} />
          <Button
            type="button"
            disabled={busy}
            onClick={() => run("link", () => sharing.addLink(boardUid, access, linkRole))}
          >
            {t("Share_Create_Link")}
          </Button>
        </div>
        <Failure reason={failure?.part === "link" ? failure.reason : null} />
        <div
          role="radiogroup"
          aria-labelledby="share-links"
          className="space-y-2 border-t border-gray-200 pt-3 dark:border-gray-700"
        >
          <Subtitle>
            <span id="share-links">{t("Share_Links")}</span>
          </Subtitle>
          {links.length === 0 && <Empty>{t("Share_No_Links")}</Empty>}
          {links.map((item) => (
            <div key={item.token} className={rowClass(item.token === link?.token)}>
              <label className="flex min-w-0 flex-[1_1_14rem] cursor-pointer items-start gap-2">
                <input
                  type="radio"
                  name="share-link"
                  className="mt-1"
                  checked={item.token === link?.token}
                  onChange={() => setChosenLink(item.token)}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{t(`Share_${item.access}`)}</span>
                  <span className="block font-mono text-xs break-all text-gray-600 dark:text-gray-400">
                    {item.url}
                  </span>
                </span>
              </label>
              <div className="ml-auto flex gap-2">
                <Choice
                  label={`${t("Share_Rights")} ${item.url}`}
                  values={ROLES}
                  value={item.role}
                  disabled={busy}
                  onChange={(next) =>
                    run("link", () => sharing.changeLink(boardUid, item.token, item.access, next))
                  }
                />
                <Button type="button" variant="secondary" onClick={() => copy(item.token, item.url)}>
                  {t(copied === item.token ? "Share_Copied" : "Share_Copy")}
                </Button>
              </div>
            </div>
          ))}
          {links.length > 0 && (
            <Button
              type="button"
              variant="outline"
              disabled={busy || !link}
              onClick={async () => {
                if (link && (await run("link", () => sharing.removeLink(boardUid, link.token))))
                  setChosenLink(null);
              }}
            >
              {t("Share_Remove_Link")}
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}

export function ShareDialog({
  board,
  share,
  sharing,
  onChange,
  onClose,
  openSettings,
}: {
  board: Board | null;
  share: Share | undefined;
  sharing: SharingActions | null;
  onChange: (share: Share) => void;
  onClose: () => void;
  openSettings: () => void;
}) {
  const { t } = useTranslation();
  useBackButton(board !== null, onClose);
  return (
    <Dialog.Root open={board !== null} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50" />
        <Dialog.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => {
            if (document.activeElement?.matches("[role=combobox][aria-expanded=true]")) e.preventDefault();
          }}
          className="fixed top-1/2 left-1/2 max-h-[calc(100dvh-1rem)] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 transform overflow-y-auto rounded-lg bg-white p-4 text-gray-900 shadow-lg sm:max-w-xl sm:p-6 dark:bg-gray-800 dark:text-white"
        >
          <Dialog.Title className="text-lg font-bold break-words">
            {t("Share_Title", { name: board?.name })}
          </Dialog.Title>
          {sharing && board?.uid ? (
            <Content
              key={board.uid}
              boardUid={board.uid}
              share={share}
              sharing={sharing}
              onChange={onChange}
            />
          ) : (
            <div className="mt-4 space-y-4">
              <p>{t("Share_Needs_Server")}</p>
              <Button
                type="button"
                onClick={() => {
                  onClose();
                  openSettings();
                }}
              >
                {t("Sync_Open_Settings")}
              </Button>
            </div>
          )}
          <div className="mt-6 flex justify-end">
            <Dialog.Close asChild>
              <Button variant="secondary">{t("Share_Close")}</Button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
