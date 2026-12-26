import { beforeEach, describe, expect, test, vi } from "vitest";
import { TestDb } from "@/test/sqlite";
import { DatabaseService } from "../db/dbClass";
import type { SyncRequest } from "./protocol";
import { SyncService, type SavedLogin } from "./syncService";

let db: TestDb;
let data: DatabaseService;
let saved: SavedLogin | null;
let status: number;
let empty: boolean;
let requests: SyncRequest[];
let backups: number;
let news: number;
let service: SyncService;

const URL_ = "https://s";
const board = { uid: "b", name: "Distant", color: null, created_at: 1, content_at: 1 };

/** Answers like the server would, for one account holding one board. */
const fetch = async (url: string, init?: RequestInit) => {
  if (status !== 200) return Response.json({ error: "x" }, { status });
  const path = url.slice(URL_.length);
  if (path === "/api/link") return Response.json({ id: "i", secret: "s", code: "123456", url: `${URL_}/link` });
  if (path === "/api/link/token") return Response.json({ token: "t", email: "moi", account_id: "a" });
  if (path === "/api/me") return Response.json({ account_id: "a", email: "moi", rev: 1, empty });
  if (path === "/api/devices") return Response.json([{ id: "d1", name: "PC", current: true, created_at: 0, last_used_at: 0 }]);
  if (path === "/api/sync") {
    const request = JSON.parse(init!.body as string) as SyncRequest;
    requests.push(request);
    return Response.json({ ...request, epoch: "e", cursor: 1, reset: false,
      boards: empty || request.cursor ? request.boards : [...request.boards, board], deletions: [] });
  }
  return new Response(null, { status: 204 });
};

function create() {
  return new SyncService({
    data, fetch,
    loadLogin: async () => saved,
    saveLogin: async (login) => { saved = login; },
    openUrl: async () => {},
    backup: async () => { backups++; return "/sauvegarde.yfdb"; },
    onNews: () => { news++; },
    wait: async () => {},
  });
}
const last = () => requests[requests.length - 1];
const useReal = async () => data.createBoard({ id: 0, name: "Vrai", color: null });
const names = async () => (await data.getAllBoards()).map((b) => b.name);

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = new TestDb();
  data = await DatabaseService.open(db);
  saved = null;
  status = 200;
  empty = false;
  requests = [];
  backups = news = 0;
  service = create();
});

describe("SyncService", () => {
  test("without an account, nothing is ever sent", async () => {
    await service.start(true);
    await data.createBoard({ id: 0, name: "Local", color: null });
    await service.syncNow();
    expect(service.status.state).toBe("off");
    expect(requests).toEqual([]);
    service.stop();
  });

  test("an unused device takes the account without any question", async () => {
    await service.start(true);
    await service.connect(URL_, "PC");
    expect(service.status).toMatchObject({ state: "linked", email: "moi", serverUrl: URL_, failure: null });
    expect(await names()).toEqual(["Distant"]);
    expect(saved).toEqual({ serverUrl: URL_, token: "t", email: "moi", accountId: "a" });
    expect(news).toBeGreaterThan(0);
    service.stop();
  });

  test("an empty account receives the data", async () => {
    empty = true;
    await useReal();
    await service.start(true);
    await service.connect(URL_, "PC");
    expect(requests[0].boards.length).toBe(3);
    expect(backups).toBe(0);
    service.stop();
  });

  test("with data on both sides, asks first and touches nothing", async () => {
    await useReal();
    await service.start(true);
    await service.connect(URL_, "PC");
    expect(service.status.state).toBe("choose");
    expect(requests).toEqual([]);
    expect((await names()).length).toBe(3);
    service.stop();
  });

  test.each([
    ["merge", ["Distant", "Premier Onglet", "Deuxieme Onglet", "Vrai"]],
    ["keep_account", ["Distant"]],
    ["keep_device", ["Premier Onglet", "Deuxieme Onglet", "Vrai"]],
  ] as const)("%s: makes a copy, then links", async (choice, expected) => {
    await useReal();
    await service.start(true);
    await service.connect(URL_, "PC");
    await service.choose(choice);
    expect(backups).toBe(1);
    expect(service.status).toMatchObject({ state: "linked", backupPath: "/sauvegarde.yfdb" });
    if (choice === "keep_device") {
      expect(last().deletions).toEqual([{ kind: "board", uid: "b" }]);
    } else expect((await names()).sort()).toEqual([...expected].sort());
    service.stop();
  });

  test("no copy, no replacement", async () => {
    await useReal();
    await service.start(true);
    await service.connect(URL_, "PC");
    vi.spyOn(service["options"], "backup").mockRejectedValue(new Error("disk full"));
    await service.choose("keep_account");
    expect(service.status.state).toBe("choose");
    expect((await names()).length).toBe(3);
    service.stop();
  });

  test("a failure is shown, then disappears with the next success", async () => {
    await service.start(true);
    await service.connect(URL_, "PC");
    status = 500;
    await service.syncNow();
    expect(service.status).toMatchObject({ state: "linked", failure: "server" });
    status = 200;
    await service.syncNow();
    expect(service.status).toMatchObject({ state: "linked", failure: null });
    service.stop();
  });

  test("a revoked device keeps its data and asks to log in again", async () => {
    await service.start(true);
    await service.connect(URL_, "PC");
    status = 401;
    await service.syncNow();
    expect(service.status).toMatchObject({ state: "disconnected", serverUrl: URL_ });
    expect(saved).toBeNull();
    expect(await names()).toEqual(["Distant"]);
    // Logging in again resumes: no question, no copy
    status = 200;
    await useReal();
    await service.connect(URL_, "PC");
    expect(service.status.state).toBe("linked");
    expect(await names()).toEqual(["Distant", "Vrai"]);
    service.stop();
  });

  test("a database of another account is never mixed up", async () => {
    saved = { serverUrl: URL_, token: "t", email: "moi", accountId: "a" };
    db.raw.exec(`INSERT INTO sync_state (id, server_url, account_id) VALUES (1, '${URL_}', 'autre')`);
    await useReal();
    await service.start(true);
    expect(service.status.state).toBe("choose");
    expect(requests).toEqual([]);
    service.stop();
  });

  test("resumes after a restart of the app", async () => {
    await service.start(true);
    await service.connect(URL_, "PC");
    service.stop();
    service = create();
    await service.start(true);
    await vi.waitFor(() => expect(service.status).toMatchObject({ state: "linked", failure: null, syncing: false }));
    expect(last().cursor).toBe(1);
    service.stop();
  });

  test("a local change is sent by itself", async () => {
    await service.start(true);
    await service.connect(URL_, "PC");
    const before = requests.length;
    await useReal();
    await vi.waitFor(() => expect(requests.length).toBeGreaterThan(before), { timeout: 2000 });
    expect(last().boards[0].name).toBe("Vrai");
    service.stop();
  });

  test("closing the app right after a change still sends it", async () => {
    await service.start(true);
    await service.connect(URL_, "PC");
    await useReal();
    await service.flush();
    expect(last().boards[0].name).toBe("Vrai");
    const count = requests.length;
    await service.flush();
    expect(requests.length).toBe(count);
    service.stop();
  });

  test("logging out keeps the data, even offline", async () => {
    await service.start(true);
    await service.connect(URL_, "PC");
    status = 500;
    await service.disconnect();
    expect(service.status.state).toBe("off");
    expect(saved).toBeNull();
    expect(await names()).toEqual(["Distant"]);
    service.stop();
  });

  test("a second click changes nothing while a choice is applied", async () => {
    await useReal();
    await service.start(true);
    await service.connect(URL_, "PC");
    const first = service.choose("keep_account");
    expect(service.status).toMatchObject({ state: "choose", busy: true });
    await Promise.all([first, service.choose("keep_account"), service.disconnect()]);
    expect(backups).toBe(1);
    expect(service.status).toMatchObject({ state: "linked", backupPath: "/sauvegarde.yfdb" });
    service.stop();
  });

  test("a failed choice can be made again", async () => {
    await useReal();
    await service.start(true);
    await service.connect(URL_, "PC");
    status = 500;
    await service.choose("merge");
    expect(service.status).toMatchObject({ state: "choose", busy: false, failure: "server" });
    status = 200;
    await service.choose("merge");
    expect(service.status.state).toBe("linked");
    service.stop();
  });

  test("connecting twice only logs in once", async () => {
    const opened: string[] = [];
    service["options"].openUrl = async (url) => { opened.push(url); };
    await service.start(true);
    await Promise.all([service.connect(URL_, "PC"), service.connect(URL_, "PC")]);
    expect(opened.length).toBe(1);
    service.stop();
  });

  test("giving up the copy gives up the choice", async () => {
    await useReal();
    await service.start(true);
    await service.connect(URL_, "PC");
    service["options"].backup = async () => null;
    await service.choose("keep_account");
    expect(service.status).toMatchObject({ state: "choose", busy: false, failure: null });
    expect((await names()).length).toBe(3);
    expect(requests).toEqual([]);
    service.stop();
  });
});
