import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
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

/** A choice between a few texts, translated from `Share_<value>`. */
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
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("edit");
  const link = share?.link ?? null;
  // Without a link yet, what the next one will allow
  const [access, setAccess] = useState<Access>("account");
  const [linkRole, setLinkRole] = useState<Role>("read");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function run(action: () => Promise<Share>): Promise<boolean> {
    setBusy(true);
    setFailure(null);
    setCopied(false);
    try {
      onChange(await action());
      return true;
    } catch (e) {
      if (!(e instanceof ApiFailure)) console.error("Failed to share:", e);
      setFailure(e instanceof ApiFailure ? e.reason : "server");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function changeLink(newAccess: Access, newRole: Role) {
    setAccess(newAccess);
    setLinkRole(newRole);
    if (link) await run(() => sharing.setLink(boardUid, newAccess, newRole));
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch (e) {
      // The address stays selectable by hand
      console.warn("Failed to copy the link:", e);
    }
  }

  return (
    <div className="mt-4 space-y-6">
      <Failure reason={failure} />
      <section className="space-y-3" aria-labelledby="share-people">
        <h3 id="share-people" className="font-semibold">
          {t("Share_People")}
        </h3>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => sharing.setMember(boardUid, email, role))) setEmail("");
          }}
        >
          <div className="min-w-0 flex-[1_1_14rem] space-y-2">
            <Label htmlFor="share-email">{t("Share_Email")}</Label>
            <Input
              id="share-email"
              type="email"
              required
              autoCapitalize="none"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <Choice label={t("Share_Rights")} values={ROLES} value={role} onChange={setRole} disabled={busy} />
          <Button type="submit" disabled={busy}>
            {t("Share_Add")}
          </Button>
        </form>
        <ul className="space-y-2">
          {share?.members.map((member) => (
            <li key={member.email} className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-[1_1_12rem] break-words">
                {member.email}
                {member.pending && (
                  <span className="block text-sm text-gray-600 dark:text-gray-400">
                    {t("Share_Pending")}
                  </span>
                )}
              </span>
              <Choice
                label={t("Share_Rights")}
                values={ROLES}
                value={member.role}
                disabled={busy}
                onChange={(next) => run(() => sharing.setMember(boardUid, member.email, next))}
              />
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                aria-label={`${t("Sync_Revoke")} ${member.email}`}
                onClick={() => run(() => sharing.setMember(boardUid, member.email, null))}
              >
                {t("Sync_Revoke")}
              </Button>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3" aria-labelledby="share-link">
        <h3 id="share-link" className="font-semibold">
          {t("Share_Link")}
        </h3>
        <div className="flex flex-wrap gap-2">
          <Choice
            label={t("Share_Access")}
            values={ACCESSES}
            value={link?.access ?? access}
            disabled={busy}
            onChange={(next) => changeLink(next, link?.role ?? linkRole)}
          />
          <Choice
            label={t("Share_Rights")}
            values={ROLES}
            value={link?.role ?? linkRole}
            disabled={busy}
            onChange={(next) => changeLink(link?.access ?? access, next)}
          />
        </div>
        {link ? (
          <>
            <div className="flex gap-2">
              <Input
                readOnly
                aria-label={t("Share_Link")}
                value={link.url}
                onFocus={(e) => e.target.select()}
              />
              <Button type="button" onClick={() => copy(link.url)}>
                {t(copied ? "Share_Copied" : "Share_Copy")}
              </Button>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => run(() => sharing.removeLink(boardUid))}
            >
              {t("Share_Remove_Link")}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            disabled={busy}
            onClick={() => run(() => sharing.setLink(boardUid, access, linkRole))}
          >
            {t("Share_Create_Link")}
          </Button>
        )}
      </section>
    </div>
  );
}

/** Shares a board with people, or with a link. */
export function ShareDialog({
  board,
  share,
  sharing,
  onChange,
  onClose,
  openSettings,
}: {
  /** `null` closes the dialog. */
  board: Board | null;
  share: Share | undefined;
  /** `null` when the device is not linked to a server. */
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
