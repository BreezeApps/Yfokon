import { type DatabaseService } from "../db/dbClass";
import {
  Api,
  ApiFailure,
  type Account,
  type FailureReason,
  type Fetch,
} from "./api";
import { syncOnce } from "./engine";
import { type LinkChoice } from "./localSync";
import { guessDeviceName, login, type LoginReturn } from "./login";
import { PROTOCOL } from "./protocol";
import { Scheduler } from "./scheduler";
import type { Share, SharingActions } from "./sharing";

export type SavedLogin = {
  serverUrl: string;
  token: string;
  email: string;
  accountId: string;
};

export type SyncStatus =
  | { state: "off"; failure: FailureReason | null }
  | { state: "connecting"; inBrowser: boolean }
  | {
      state: "choose";
      email: string;
      serverUrl: string;
      failure: FailureReason | "backup" | null;
      busy: boolean;
    }
  | {
      state: "linked";
      email: string;
      serverUrl: string;
      syncing: boolean;
      lastSync: number | null;
      failure: FailureReason | null;
      backupPath: string | null;
    }
  | { state: "disconnected"; serverUrl: string; failure: FailureReason | null };

const FLUSH_TIMEOUT = 3_000;

const NOTHING = {
  protocol: PROTOCOL, epoch: "", boards: [], collections: [], tasks: [], deletions: [],
};

type Options = {
  data: DatabaseService;
  fetch: Fetch;
  loadLogin: () => Promise<SavedLogin | null>;
  saveLogin: (login: SavedLogin | null) => Promise<void>;
  openUrl: (url: string) => Promise<void>;
  listen: () => Promise<LoginReturn>;
  backup: () => Promise<string | null>;
  onNews: () => void;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
};

function reasonOf(error: unknown): FailureReason {
  if (error instanceof ApiFailure) return error.reason;
  console.error("Sync failed:", error);
  return "server";
}

export class SyncService {
  status: SyncStatus = { state: "off", failure: null };
  private listeners = new Set<() => void>();
  private scheduler = new Scheduler(() => this.exchange());
  private saved: SavedLogin | null = null;
  private visible = true;
  private stopped = false;
  private connecting: AbortController | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(private options: Options) {}

  private get local() {
    return this.options.data.sync;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getStatus = () => this.status;

  private setStatus(status: SyncStatus) {
    if (this.stopped) return;
    this.status = status;
    for (const listener of this.listeners) listener();
  }

  private updateLinked(changes: Partial<Extract<SyncStatus, { state: "linked" }>>) {
    if (this.status.state === "linked") this.setStatus({ ...this.status, ...changes });
  }

  async start(visible: boolean) {
    this.visible = visible;
    this.unsubscribe = this.options.data.subscribe(() => this.scheduler.changed());
    this.saved = await this.options.loadLogin();
    await this.resume();
  }

  stop() {
    this.stopped = true;
    this.connecting?.abort();
    this.scheduler.stop();
    this.unsubscribe?.();
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    this.scheduler.setVisible(visible);
  }

  private api(saved: SavedLogin) {
    return new Api(saved.serverUrl, saved.token, this.options.fetch);
  }

  private async resume(failure: FailureReason | null = null) {
    const state = await this.local.getState();
    if (this.stopped) return;
    if (!this.saved) {
      this.setStatus(
        state
          ? { state: "disconnected", serverUrl: state.server_url, failure }
          : { state: "off", failure },
      );
    } else if (
      state?.server_url === this.saved.serverUrl &&
      state.account_id === this.saved.accountId
    ) {
      this.setLinked(null);
    } else {
      this.askChoice(null);
    }
  }

  private setLinked(backupPath: string | null) {
    const { email, serverUrl } = this.saved!;
    this.setStatus({
      state: "linked", email, serverUrl, syncing: false, lastSync: null, failure: null, backupPath,
    });
    if (!this.stopped) this.scheduler.start(this.visible);
  }

  private askChoice(failure: FailureReason | "backup" | null, busy = false) {
    const { email, serverUrl } = this.saved!;
    this.setStatus({ state: "choose", email, serverUrl, failure, busy });
  }

  private async setLogin(saved: SavedLogin | null) {
    this.saved = saved;
    await this.options.saveLogin(saved);
  }

  async connect(serverUrl: string) {
    if (this.connecting) return;
    const abort = new AbortController();
    this.connecting = abort;
    this.setStatus({ state: "connecting", inBrowser: false });
    try {
      const { token, email, account_id } = await login({
        fetch: this.options.fetch,
        serverUrl,
        deviceName: guessDeviceName(),
        signal: abort.signal,
        listen: this.options.listen,
        openUrl: async (url) => {
          this.setStatus({ state: "connecting", inBrowser: true });
          await this.options.openUrl(url);
        },
        wait: this.options.wait,
      });
      await this.setLogin({ serverUrl, token, email, accountId: account_id });
      const account = await this.api(this.saved!).me();
      const plan = await this.local.planLink(serverUrl, account);
      if (plan === "ask") this.askChoice(null);
      else {
        if (plan !== "resume") await this.local.link(serverUrl, account, plan, []);
        this.setLinked(null);
        await this.idle();
      }
    } catch (e) {
      if (abort.signal.aborted) await this.resume();
      else if (this.saved) this.askChoice(reasonOf(e));
      else await this.resume(reasonOf(e));
    } finally {
      this.connecting = null;
    }
  }

  cancelConnect() {
    this.connecting?.abort();
  }

  async choose(choice: Exclude<LinkChoice, "send">) {
    if (!this.saved || this.status.state !== "choose" || this.status.busy) return;
    const saved = this.saved;
    this.askChoice(null, true);
    try {
      const api = this.api(saved);
      const account: Account = await api.me();
      let backupPath: string | null;
      try {
        backupPath = await this.options.backup();
      } catch (e) {
        console.error("Failed to copy the database:", e);
        this.askChoice("backup");
        return;
      }
      if (backupPath === null) {
        this.askChoice(null);
        return;
      }
      let uids: string[] = [];
      if (choice === "keep_device") {
        uids = (await api.sync({ ...NOTHING, cursor: 0 })).boards.map(({ uid }) => uid);
      } else if (choice === "merge") {
        uids = (await api.sync({ ...NOTHING, cursor: 1 })).deletions.map(({ uid }) => uid);
      }
      await this.local.link(saved.serverUrl, account, choice, uids);
      this.setLinked(backupPath);
      this.options.onNews();
      await this.idle();
    } catch (e) {
      const reason = reasonOf(e);
      if (reason === "unauthorized") {
        await this.setLogin(null);
        await this.resume(reason);
      } else this.askChoice(reason);
    }
  }

  async syncNow() {
    if (this.status.state !== "linked") return;
    this.scheduler.now();
    await this.idle();
  }

  async flush() {
    if (!this.scheduler.isWaiting) return;
    await Promise.race([
      this.syncNow(),
      new Promise((resolve) => setTimeout(resolve, FLUSH_TIMEOUT)),
    ]);
  }

  private current: Promise<void> = Promise.resolve();

  private async idle() {
    let last;
    do {
      last = this.current;
      await last;
      await Promise.resolve();
    } while (last !== this.current);
  }

  private exchange(): Promise<void> {
    this.current = this.doExchange();
    return this.current;
  }

  private async doExchange() {
    if (!this.saved || this.status.state !== "linked") return;
    const api = this.api(this.saved);
    this.updateLinked({ syncing: true });
    try {
      const news = await syncOnce(this.local, (request) => api.sync(request));
      this.updateLinked({ syncing: false, lastSync: Date.now(), failure: null });
      if (news && !this.stopped) this.options.onNews();
    } catch (e) {
      if (this.stopped) return;
      const reason = reasonOf(e);
      if (reason === "unauthorized") {
        this.scheduler.stop();
        await this.setLogin(null);
        await this.resume(reason);
      } else this.updateLinked({ syncing: false, failure: reason });
    }
  }

  async devices() {
    return this.saved ? await this.api(this.saved).devices() : [];
  }

  async revokeDevice(id: string) {
    if (this.saved) await this.api(this.saved).revokeDevice(id);
  }

  readonly sharing: SharingActions = {
    list: async () => (this.saved ? await this.api(this.saved).shares() : []),
    setMember: (uid, email, role) => this.share((api) => api.setMember(uid, email, role)),
    searchUsers: async (typed) => (this.saved ? await this.api(this.saved).searchUsers(typed) : []),
    addLink: (uid, access, role) => this.share((api) => api.addLink(uid, access, role)),
    changeLink: (uid, token, access, role) =>
      this.share((api) => api.changeLink(uid, token, access, role)),
    removeLink: (uid, token) => this.share((api) => api.removeLink(uid, token)),
  };

  private async share(action: (api: Api) => Promise<Share>): Promise<Share> {
    if (!this.saved) throw new ApiFailure("unauthorized");
    await this.syncNow();
    return await action(this.api(this.saved));
  }

  async disconnect() {
    if (this.status.state === "choose" && this.status.busy) return;
    this.scheduler.stop();
    await this.idle();
    if (this.saved) {
      try {
        const own = (await this.devices()).find(({ current }) => current);
        if (own) await this.revokeDevice(own.id);
      } catch (e) {
        console.error("Failed to revoke this device:", e);
      }
    }
    await this.setLogin(null);
    await this.local.unlink();
    this.setStatus({ state: "off", failure: null });
  }
}
