import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { DatabaseService } from "@/lib/db/dbClass";
import { Api } from "@/lib/sync/api";
import { syncOnce } from "@/lib/sync/engine";
import { LocalSync } from "@/lib/sync/localSync";
import type { Role } from "@/lib/sync/sharing";
import { SyncService } from "@/lib/sync/syncService";
import { TestDb } from "@/test/sqlite";
import { RealServer } from "./server";

let server: RealServer;
beforeAll(async () => { server = await RealServer.start(); });
afterAll(() => server?.stop());

class Device {
  online = true;
  /** Called once the server has answered, before the answer is applied. */
  during: (() => Promise<void>) | null = null;
  constructor(readonly db: TestDb, readonly data: DatabaseService, readonly api: Api) {}

  static async create(account: string): Promise<Device> {
    const db = new TestDb();
    const data = await DatabaseService.open(db);
    db.raw.exec("DELETE FROM boards");
    db.raw.prepare("INSERT INTO sync_state (id, server_url, account_id) VALUES (1, ?, ?)")
      .run(server.url, account);
    return new Device(db, data, new Api(server.url, server.addToken(account), fetch));
  }

  sync() {
    return syncOnce(new LocalSync(this.db), async (request) => {
      if (!this.online) throw new Error("offline");
      const response = await this.api.sync(request);
      await this.during?.();
      return response;
    });
  }

  async addList(): Promise<number> {
    const board = await this.data.createBoard({ id: 0, name: "Maison", color: null });
    return await this.data.createCollection({ id: 0, board_id: board, names: "Courses", color: null });
  }

  async addTask(list: number, name: string, order = 0) {
    await this.data.createTask({
      id: 0, collection_id: list, task_order: order, names: name,
      descriptions: null, due_date: null, status: "pending",
    });
  }

  async task(name: string) {
    return (await this.data.getAllTasks()).find((task) => task.names === name)!;
  }

  /** Everything the user sees, without the ids of this device. */
  async view() {
    const boards = [];
    for (const board of await this.data.getAllBoards()) {
      const lists = [];
      for (const list of await this.data.getCollectionsByBoard(board.id)) {
        const tasks = await this.data.getTasksByCollection(list.id);
        lists.push([list.names, list.color, tasks.map((t) => [t.names, t.status, t.descriptions])]);
      }
      boards.push([board.name, board.color, lists]);
    }
    return boards;
  }
}

describe("devices and the real server", () => {
  let account: string;
  let pc: Device;
  let phone: Device;
  let count = 0;

  beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    account = `account-${count++}`;
    server.addAccount(account);
    pc = await Device.create(account);
    phone = await Device.create(account);
  });

  test("created on the PC, checked on the phone, seen as done on the PC", async () => {
    await pc.addTask(await pc.addList(), "Pain");
    await pc.sync();
    await phone.sync();
    await phone.data.setTaskStatus((await phone.task("Pain")).id, "done");
    await phone.sync();
    expect(await pc.sync()).toBe(true);
    expect((await pc.task("Pain")).status).toBe("done");
  });

  test("a new title and a check made offline are both kept", async () => {
    await pc.addTask(await pc.addList(), "Pain");
    await pc.sync();
    await phone.sync();
    pc.online = phone.online = false;
    await pc.data.updateTask({ ...(await pc.task("Pain")), names: "Pain complet" });
    await phone.data.setTaskStatus((await phone.task("Pain")).id, "done");
    await expect(phone.sync()).rejects.toThrow("offline");
    pc.online = phone.online = true;
    for (const device of [pc, phone, pc]) await device.sync();
    expect(await pc.view()).toEqual([["Maison", null, [["Courses", null, [["Pain complet", "done", null]]]]]]);
    expect(await phone.view()).toEqual(await pc.view());
  });

  test("a copy of the database file on another device just works", async () => {
    await pc.addTask(await pc.addList(), "Pain");
    await pc.sync();
    // Same content, same uids, same cursor
    for (const table of ["boards", "collections", "tasks"]) {
      for (const row of await pc.db.select<any[]>(`SELECT * FROM ${table}`)) {
        const keys = Object.keys(row);
        phone.db.raw.prepare(`INSERT INTO ${table} (${keys}) VALUES (${keys.map(() => "?")})`)
          .run(...(Object.values(row) as any[]));
      }
    }
    await phone.data.setTaskStatus((await phone.task("Pain")).id, "done");
    await phone.sync();
    await pc.sync();
    expect(await pc.view()).toEqual(await phone.view());
    expect((await pc.data.getAllTasks()).length).toBe(1);
  });

  test("keeping both sides keeps what was deleted elsewhere while logged out", async () => {
    const list = await pc.addList();
    await pc.addTask(list, "Pain");
    await pc.sync();
    await phone.sync();
    const local = new LocalSync(phone.db);
    await local.unlink();
    const phoneList = (await phone.data.getAllCollections())[0].id;
    await phone.addTask(phoneList, "Ecrite sans compte", 1);
    await pc.data.removeCollection(list);
    await pc.sync();

    const service = new SyncService({
      data: phone.data, fetch,
      loadLogin: async () => ({
        serverUrl: server.url, token: server.addToken(account), email: "", accountId: account,
      }),
      saveLogin: async () => {},
      openUrl: async () => {},
      listen: async () => { throw new Error("not used"); },
      backup: async () => "/copie",
      onNews: () => {},
    });
    await service.start(true);
    expect(service.status.state).toBe("choose");
    await service.choose("merge");
    expect(service.status).toMatchObject({ state: "linked", failure: null });
    service.stop();
    await pc.sync();
    const expected = [["Maison", null, [["Courses", null,
      [["Pain", "pending", null], ["Ecrite sans compte", "pending", null]]]]]];
    expect(await phone.view()).toEqual(expected);
    expect(await pc.view()).toEqual(expected);
  });

  test("a deletion learnt again after a restore survives a crash", async () => {
    const list = await pc.addList();
    await pc.sync();
    await phone.sync();
    await pc.data.removeCollection(list);
    await pc.sync();
    server.renewEpoch();
    phone.db.beforeExecute = (query) => {
      if (query.startsWith("DELETE FROM collections")) throw new Error("killed");
    };
    await expect(phone.sync()).rejects.toThrow("killed");
    phone.db.beforeExecute = null;
    await phone.sync();
    expect(await phone.view()).toEqual([["Maison", null, []]]);
  });

  test("a clock one hour ahead does not block the other device", async () => {
    await pc.addTask(await pc.addList(), "Pain");
    await pc.sync();
    await phone.sync();
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 3_600_000);
    await phone.data.updateTask({ ...(await phone.task("Pain")), names: "Futur" });
    vi.mocked(Date.now).mockRestore();
    await phone.sync();
    await pc.sync();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await pc.data.updateTask({ ...(await pc.task("Futur")), names: "Present" });
    await pc.sync();
    await phone.sync();
    expect((await phone.data.getAllTasks()).map((t) => t.names)).toEqual(["Present"]);
  });

  test("the first sync can hold two thousand tasks", async () => {
    const list = await pc.addList();
    for (let i = 0; i < 2000; i++) await pc.addTask(list, `Tache ${i}`, i);
    await pc.sync();
    await phone.sync();
    expect(await phone.view()).toEqual(await pc.view());
  });

  test("a shared tab follows its members, and a reader cannot change it", async () => {
    const list = await pc.addList();
    await pc.addTask(list, "Pain");
    await pc.addTask(list, "Lait", 1);
    await pc.sync();
    const guest = `account-${count++}`;
    server.addAccount(guest);
    const friend = await Device.create(guest);
    const uid = (await pc.data.getAllBoards())[0].uid!;
    const link = async (role: Role) => (await pc.api.setLink(uid, "account", role)).link!;
    await friend.api.joinShared((await link("read")).url.split("#share=")[1]);
    await friend.sync();
    expect(await friend.view()).toEqual(await pc.view());

    // Offline changes of a reader, undone at the next syncs
    const before = await pc.view();
    await friend.data.updateTask({ ...(await friend.task("Pain")), names: "Pirate" });
    await friend.data.removeTask((await friend.task("Lait")).id);
    await friend.addTask((await friend.data.getAllCollections())[0].id, "Ajout", 5);
    for (const device of [friend, friend, pc, phone]) await device.sync();
    expect(await friend.view()).toEqual(before);
    expect(await pc.view()).toEqual(before);

    // The owner deletes the tab: it goes away everywhere
    await pc.data.removeBoard((await pc.data.getAllBoards())[0].id);
    for (const device of [pc, phone, friend]) await device.sync();
    expect(await friend.view()).toEqual([]);
  });

  test("two accounts editing the same tab end up with the same data", async () => {
    let clock = Date.now() - 10_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => ++clock);
    for (let seed = 1; seed <= 10; seed++) {
      let state = seed;
      const random = (max: number) => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return Math.floor((state / 2147483648) * max);
      };
      const accounts = [`owner-${seed}`, `editor-${seed}`];
      accounts.forEach((id) => server.addAccount(id));
      const owner = await Device.create(accounts[0]);
      const list = await owner.addList();
      for (let i = 0; i < 5; i++) await owner.addTask(list, `T${i}`, i);
      await owner.sync();
      const uid = (await owner.data.getAllBoards())[0].uid!;
      const { link } = await owner.api.setLink(uid, "account", "edit");
      const editor = await Device.create(accounts[1]);
      await editor.api.joinShared(link!.url.split("#share=")[1]);
      const devices = [owner, await Device.create(accounts[0]), editor, await Device.create(accounts[1])];
      for (const device of devices) await device.sync();
      for (let step = 0; step < 80; step++) {
        const device = devices[random(4)];
        const tasks = await device.data.getAllTasks();
        const lists = await device.data.getAllCollections();
        const board = (await device.data.getAllBoards())[0].id;
        const action = random(8);
        const task = tasks[random(tasks.length)];
        const target = lists[random(lists.length)];
        if (action < 3) await device.sync();
        else if (action === 3 && target) await device.addTask(target.id, `N${step}`, random(5));
        else if (action === 4 && task) await device.data.updateTask({ ...task, names: `R${step}` });
        else if (action === 5 && task) await device.data.setTaskStatus(task.id, "done");
        else if (action === 6 && task && target) {
          await device.data.updateTasksOrder(target.id, [{ id: task.id, task_order: random(5) }]);
        } else if (action === 7) {
          if (random(3) === 0 && task) await device.data.removeTask(task.id);
          else if (random(6) === 0 && target) await device.data.removeCollection(target.id);
          else await device.data.createCollection({ id: 0, board_id: board, names: `L${step}`, color: null });
        }
      }
      for (let round = 0; round < 3; round++) for (const device of devices) await device.sync();
      const views = await Promise.all(devices.map((device) => device.view()));
      for (const view of views) expect(view, `seed ${seed}`).toEqual(views[0]);
    }
    vi.mocked(Date.now).mockRestore();
  });

  test("devices always end up with the same data, whatever happens", async () => {
    // Every change gets its own date, in the past so that the server never corrects it
    let clock = Date.now() - 10_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => ++clock);
    // Reproducible: the seed is in the name of a failure
    let checked = 0;
    for (let seed = 1; seed <= 25; seed++) {
      let state = seed;
      const random = (max: number) => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return Math.floor((state / 2147483648) * max);
      };
      const pick = <T,>(items: T[]) => items[random(items.length)];
      const id = `random-${seed}`;
      server.addAccount(id);
      const devices = await Promise.all([1, 2, 3].map(() => Device.create(id)));
      const list = await devices[0].addList();
      for (let i = 0; i < 6; i++) await devices[0].addTask(list, `Depart ${i}`, i);

      // Last value the user gave to each task, and the tasks they deleted
      const names = new Map<string, string | null>();
      const statuses = new Map<string, string>();
      const removed = new Set<string>();
      const change = async (device: Device, step: string) => {
        const { data } = device;
        const boards = await data.getAllBoards();
        const lists = await data.getAllCollections();
        const tasks = await data.getAllTasks();
        // Mostly changes on existing tasks: that is where devices contradict each other
        const action = pick([0, 1, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 6, 7]);
        if (action === 0) await data.createBoard({ id: 0, name: `B${step}`, color: null });
        else if (action === 1 && boards.length) {
          await data.createCollection({ id: 0, board_id: pick(boards).id, names: `L${step}`, color: null });
        } else if (action === 2 && lists.length) await device.addTask(pick(lists).id, `T${step}`, random(5));
        else if (action === 3 && tasks.length) {
          const task: any = pick(tasks);
          await data.updateTask({ ...task, names: `R${step}` });
          names.set(task.uid, `R${step}`);
        }
        else if (action === 4 && tasks.length) {
          const task: any = pick(tasks);
          const status = task.status === "done" ? "pending" : "done";
          await data.setTaskStatus(task.id, status);
          statuses.set(task.uid, status);
        }
        else if (action === 5 && tasks.length) {
          await data.updateTasksOrder(pick(lists).id, [{ id: pick(tasks).id, task_order: random(5) }]);
        } else if (action === 6 && tasks.length) {
          const task: any = pick(tasks);
          await data.removeTask(task.id);
          removed.add(task.uid);
        }
        else if (action === 7 && random(4) === 0) {
          if (random(2) && lists.length) await data.removeCollection(pick(lists).id);
          else if (boards.length) await data.removeBoard(pick(boards).id);
        }
      };
      for (let step = 0; step < 80; step++) {
        const device = pick(devices);
        if (random(3) > 0) await change(device, `${step}`);
        else {
          // Half of the time, the user keeps working during the exchange
          device.during = random(2)
            ? async () => { for (let i = 0; i < 3; i++) await change(device, `${step}-${i}`); }
            : null;
          await device.sync();
          device.during = null;
        }
      }
      for (let round = 0; round < 2; round++) for (const device of devices) await device.sync();
      checked += (await devices[0].data.getAllTasks()).length;
      const views = await Promise.all(devices.map((device) => device.view()));
      expect(views[1], `seed ${seed}`).toEqual(views[0]);
      expect(views[2], `seed ${seed}`).toEqual(views[0]);
      for (const task of (await devices[0].data.getAllTasks()) as any[]) {
        const label = `seed ${seed}, task ${task.names}`;
        expect(removed.has(task.uid), label).toBe(false);
        if (names.has(task.uid)) expect(task.names, label).toBe(names.get(task.uid));
        if (statuses.has(task.uid)) expect(task.status, label).toBe(statuses.get(task.uid));
      }
      expect((await new LocalSync(devices[0].db).collectChanges()).changes.tasks).toEqual([]);
    }
    // Otherwise the scenarios deleted nearly everything, and checked nearly nothing
    expect(checked).toBeGreaterThan(100);
  });
});
