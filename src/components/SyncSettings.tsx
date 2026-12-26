import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { getDate } from "@/lib/i18n";
import { ApiFailure, type Device } from "@/lib/sync/api";
import { toServerUrl } from "@/lib/sync/login";
import { type SyncService, type SyncStatus } from "@/lib/sync/syncService";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

function guessDeviceName(): string {
  const agent = navigator.userAgent;
  if (/Android/i.test(agent)) return "Android";
  if (/iPhone|iPad/i.test(agent)) return "iOS";
  if (/Windows/i.test(agent)) return "Windows";
  if (/Macintosh/i.test(agent)) return "Mac";
  return "Linux";
}

function Failure({ reason }: { reason: string | null }) {
  const { t } = useTranslation();
  if (!reason) return null;
  return (
    <p role="alert" className="text-sm text-red-700 dark:text-red-400">
      {t(`Sync_Error_${reason}`)}
    </p>
  );
}

function ConnectForm({
  service,
  defaultUrl,
  children,
}: {
  service: SyncService;
  defaultUrl: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [url, setUrl] = useState(defaultUrl);
  const [name, setName] = useState(guessDeviceName);
  const [invalid, setInvalid] = useState(false);

  function connect() {
    const serverUrl = toServerUrl(url);
    setInvalid(serverUrl === null);
    if (serverUrl) service.connect(serverUrl, name);
  }

  return (
    <div
      className="space-y-4"
      onKeyDown={(e) => {
        // The settings are one big form, whose first button chooses the database file
        if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
        e.preventDefault();
        connect();
      }}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="sync-url">{t("Sync_Server")}</Label>
          <Input
            id="sync-url"
            type="url"
            inputMode="url"
            autoCapitalize="none"
            placeholder="https://"
            value={url}
            aria-invalid={invalid}
            onChange={(e) => setUrl(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="sync-device">{t("Sync_Device_Name")}</Label>
          <Input
            id="sync-device"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
      </div>
      {invalid && <Failure reason="address" />}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={connect}>
          {t("Sync_Connect")}
        </Button>
        {children}
      </div>
    </div>
  );
}

/** The devices linked to the account. */
export function Devices({
  service,
}: {
  service: { devices(): Promise<Device[]>; revokeDevice(id: string): Promise<void> };
}) {
  const { t } = useTranslation();
  const [devices, setDevices] = useState<Device[]>([]);
  const [failure, setFailure] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    try {
      await action();
      setDevices(await service.devices());
      setFailure(null);
    } catch (e) {
      setFailure(e instanceof ApiFailure ? e.reason : "server");
    }
  }

  useEffect(() => {
    run(async () => {});
  }, [service]);

  return (
    <div className="space-y-2">
      <h3 className="font-semibold">{t("Sync_Devices")}</h3>
      <Failure reason={failure} />
      <ul className="space-y-2">
        {devices.map((device) => (
          <li key={device.id} className="flex items-center justify-between gap-3">
            <span className="min-w-0 break-words">
              {device.name}
              <span className="block text-sm text-gray-600 dark:text-gray-400">
                {device.current
                  ? t("Sync_This_Device")
                  : t("Sync_Last_Used", { date: getDate(new Date(device.last_used_at)) })}
              </span>
            </span>
            {!device.current && (
              <Button
                type="button"
                variant="outline"
                onClick={() => run(() => service.revokeDevice(device.id))}
              >
                {t("Sync_Revoke")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Content({ service, status }: { service: SyncService; status: SyncStatus }) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);

  switch (status.state) {
    case "off":
      return (
        <>
          <p>{t("Sync_Intro")}</p>
          <Failure reason={status.failure} />
          <ConnectForm service={service} defaultUrl="" />
        </>
      );

    case "connecting":
      return (
        <>
          <p>{t(status.code ? "Sync_Check_Code" : "Sync_Contacting")}</p>
          {status.code && (
            <p className="text-3xl font-bold tracking-[0.3em]">{status.code}</p>
          )}
          <Button type="button" variant="outline" onClick={() => service.cancelConnect()}>
            {t("Cancel")}
          </Button>
        </>
      );

    case "choose":
      return (
        <>
          <p>{t("Sync_Choose", { email: status.email })}</p>
          <p className="text-sm text-gray-600 dark:text-gray-400">{t("Sync_Choose_Copy")}</p>
          <Failure reason={status.failure} />
          {status.busy && <p role="status">{t("Sync_Running")}</p>}
          <div className="flex flex-col items-start gap-2">
            <Button type="button" disabled={status.busy} onClick={() => service.choose("merge")}>
              {t("Sync_Merge")}
            </Button>
            <Button type="button" disabled={status.busy} variant="outline" onClick={() => service.choose("keep_account")}>
              {t("Sync_Keep_Account")}
            </Button>
            {confirming ? (
              <div className="space-y-2 rounded-md border border-red-700 p-3 dark:border-red-400">
                <p>{t("Sync_Keep_Device_Confirm")}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    disabled={status.busy}
                    variant="destructive"
                    onClick={() => {
                      setConfirming(false);
                      service.choose("keep_device");
                    }}
                  >
                    {t("Sync_Replace_Account")}
                  </Button>
                  <Button type="button" disabled={status.busy} variant="outline" onClick={() => setConfirming(false)}>
                    {t("Cancel")}
                  </Button>
                </div>
              </div>
            ) : (
              <Button type="button" disabled={status.busy} variant="outline" onClick={() => setConfirming(true)}>
                {t("Sync_Keep_Device")}
              </Button>
            )}
            <Button type="button" disabled={status.busy} variant="ghost" onClick={() => service.disconnect()}>
              {t("Sync_Stay_Local")}
            </Button>
          </div>
        </>
      );

    case "disconnected":
      return (
        <>
          <p>{t("Sync_Disconnected")}</p>
          <Failure reason={status.failure === "unauthorized" ? null : status.failure} />
          <ConnectForm service={service} defaultUrl={status.serverUrl}>
            <Button type="button" variant="ghost" onClick={() => service.disconnect()}>
              {t("Sync_Stay_Local")}
            </Button>
          </ConnectForm>
        </>
      );

    case "linked":
      return (
        <>
          <p>
            <strong className="break-words">{status.email}</strong>
            <span className="block text-sm break-words text-gray-600 dark:text-gray-400">
              {status.serverUrl}
            </span>
          </p>
          {status.backupPath && (
            <p className="text-sm break-words">
              {t("Sync_Copy_Made", { path: status.backupPath })}
            </p>
          )}
          <Failure reason={status.failure} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" disabled={status.syncing} onClick={() => service.syncNow()}>
              {t("Sync_Now")}
            </Button>
            <span className="text-sm">
              {status.syncing
                ? t("Sync_Running")
                : status.lastSync !== null &&
                  t("Sync_Last", { date: getDate(new Date(status.lastSync)) })}
            </span>
          </div>
          <Devices service={service} />
          <Button type="button" variant="outline" onClick={() => service.disconnect()}>
            {t("Sync_Disconnect")}
          </Button>
        </>
      );
  }
}

/** The part of the settings that links this device to a server. */
export function SyncSettings({
  service,
  status,
}: {
  service: SyncService | null;
  status: SyncStatus;
}) {
  const { t } = useTranslation();
  if (!service) return null;
  return (
    <section aria-labelledby="sync-title" className="space-y-4 text-gray-900 dark:text-white">
      <h2 id="sync-title" className="text-lg font-semibold">
        {t("Sync")}
      </h2>
      <Content service={service} status={status} />
    </section>
  );
}

/** Shown outside the settings: without an action of the user, nothing is synced any more. */
export function SyncBanner({
  status,
  openSettings,
}: {
  status: SyncStatus;
  openSettings: () => void;
}) {
  const { t } = useTranslation();
  if (status.state !== "disconnected" && status.state !== "choose") return null;
  return (
    <div
      role="status"
      className="flex shrink-0 flex-wrap items-center justify-center gap-3 bg-amber-200 px-4 py-2 text-gray-900"
    >
      {t(status.state === "choose" ? "Sync_Banner_Choose" : "Sync_Disconnected")}
      <Button type="button" size="sm" onClick={openSettings}>
        {t("Sync_Open_Settings")}
      </Button>
    </div>
  );
}
