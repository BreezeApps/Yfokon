import { beforeEach, describe, expect, test, vi } from "vitest";
import { TestDb } from "@/test/sqlite";
import { DatabaseService } from "../db/dbClass";
import type { Account } from "./api";
import { LocalSync } from "./localSync";

let db: TestDb;
let service: DatabaseService;
let sync: LocalSync;
const account = (changes: Partial<Account> = {}): Account => ({
  account_id: "a", email: "moi@exemple.fr", rev: 3, empty: false, ...changes,
});
const uids = async () =>
  (await db.select<{ uid: string }[]>("SELECT uid FROM boards ORDER BY id")).map((row) => row.uid);

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  db = new TestDb();
  service = await DatabaseService.open(db);
  sync = new LocalSync(db);
});

describe("what to do with the data when linking", () => {
  test("an empty account receives the data of the device", async () => {
    expect(await sync.planLink("https://s", account({ empty: true }))).toBe("send");
    await service.createBoard({ id: 0, name: "Vrai", color: null });
    expect(await sync.planLink("https://s", account({ empty: true }))).toBe("send");
  });

  test("untouched examples give way to the account", async () => {
    expect(await sync.planLink("https://s", account())).toBe("keep_account");
  });

  test("real data on both sides: the user decides", async () => {
    const [task] = await service.getAllTasks();
    await service.setTaskStatus(task.id, "done");
    expect(await sync.planLink("https://s", account())).toBe("ask");
  });

  test("a database already linked to this account just resumes", async () => {
    await sync.link("https://s", account(), "send", []);
    await service.createBoard({ id: 0, name: "Vrai", color: null });
    expect(await sync.planLink("https://s", account())).toBe("resume");
    expect(await sync.planLink("https://s", account({ account_id: "autre" }))).toBe("ask");
    expect(await sync.planLink("https://autre", account())).toBe("ask");
  });
});

describe("linking", () => {
  test("send: everything is sent, with the same uids", async () => {
    const before = await uids();
    db.raw.exec("UPDATE boards SET dirty = 0; UPDATE tasks SET dirty = 0");
    await sync.link("https://s", account({ rev: 0, empty: true }), "send", []);
    const { changes } = await sync.collectChanges();
    expect(changes.boards.map((b) => b.uid).sort()).toEqual([...before].sort());
    expect(changes.tasks.length).toBe(2);
    expect(await sync.getState()).toEqual({
      server_url: "https://s", account_id: "a", epoch: "", cursor: 0,
    });
  });

  test("send to an emptied account: new uids, since the old ones may be deleted there", async () => {
    const before = await uids();
    await sync.link("https://s", account({ rev: 9, empty: true }), "send", []);
    expect((await uids()).some((uid) => before.includes(uid))).toBe(false);
  });

  test("merge: keeps and sends everything", async () => {
    const before = await uids();
    await sync.link("https://s", account(), "merge", []);
    expect(await uids()).toEqual(before);
    expect((await sync.collectChanges()).changes.boards.length).toBe(2);
  });

  test("keep the account: the device is emptied, and sends no deletion", async () => {
    await sync.link("https://s", account(), "keep_account", []);
    expect(await service.getAllBoards()).toEqual([]);
    expect((await sync.collectChanges()).changes).toEqual({
      boards: [], collections: [], tasks: [], deletions: [],
    });
  });

  test("keep the device: deletes the boards of the account and sends its own", async () => {
    const before = await uids();
    await sync.link("https://s", account(), "keep_device", [...before, "distant"]);
    const { changes } = await sync.collectChanges();
    expect(changes.deletions.map((d) => d.uid).sort()).toEqual([...before, "distant"].sort());
    expect(changes.boards.length).toBe(2);
    expect(changes.boards.some((b) => before.includes(b.uid))).toBe(false);
  });

  test("linking to another account forgets the first one", async () => {
    await sync.link("https://s", account(), "merge", []);
    await service.removeBoard((await service.getAllBoards())[0].id);
    await sync.link("https://s", account({ account_id: "autre" }), "merge", []);
    expect(await sync.getState()).toMatchObject({ account_id: "autre", cursor: 0 });
    expect((await sync.collectChanges()).changes.deletions).toEqual([]);
  });

  test("unlinking keeps the data", async () => {
    await sync.link("https://s", account(), "merge", []);
    await sync.unlink();
    expect(await sync.getState()).toBeNull();
    expect((await service.getAllBoards()).length).toBe(2);
  });
});
