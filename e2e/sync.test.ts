import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { DatabaseService } from "@/lib/db/dbClass";
import { Api } from "@/lib/sync/api";
import { syncOnce } from "@/lib/sync/engine";
import { LocalSync } from "@/lib/sync/localSync";
import { TestDb } from "@/test/sqlite";
import { RealServer } from "./server";

let server: RealServer;
beforeAll(async () => { server = await RealServer.start(); });
afterAll(() => server?.stop());

class Device {
  online = true;
  constructor(readonly db: TestDb, readonly data: DatabaseService, private api: Api) {}

  static async create(account: string): Promise<Device> {
    const db = new TestDb();
    const data = await DatabaseService.open(db);
    db.raw.exec("DELETE FROM boards");
    db.raw.prepare("INSERT INTO sync_state (id, server_url, account_id) VALUES (1, ?, ?)")
      .run(server.url, account);
    return new Device(db, data, new Api(server.url, server.addToken(account), fetch));
  }

  sync() {
    return syncOnce(new LocalSync(this.db), (request) => {
      if (!this.online) throw new Error("offline");
      return this.api.sync(request);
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

  test("devices always end up with the same data, whatever happens", async () => {
    // Reproducible: the seed is in the name of a failure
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
      await devices[0].addTask(await devices[0].addList(), "Depart");

      for (let step = 0; step < 60; step++) {
        const device = pick(devices);
        const { data } = device;
        const boards = await data.getAllBoards();
        const lists = await data.getAllCollections();
        const tasks = await data.getAllTasks();
        const action = random(12);
        if (action <= 3) await device.sync();
        else if (action === 4) await data.createBoard({ id: 0, name: `B${step}`, color: null });
        else if (action === 5 && boards.length) {
          await data.createCollection({ id: 0, board_id: pick(boards).id, names: `L${step}`, color: null });
        } else if (action === 6 && lists.length) await device.addTask(pick(lists).id, `T${step}`, random(5));
        else if (action === 7 && tasks.length) await data.updateTask({ ...pick(tasks), names: `R${step}` });
        else if (action === 8 && tasks.length) await data.setTaskStatus(pick(tasks).id, pick(["done", "pending"]));
        else if (action === 9 && tasks.length) {
          await data.updateTasksOrder(pick(lists).id, [{ id: pick(tasks).id, task_order: random(5) }]);
        } else if (action === 10 && tasks.length) await data.removeTask(pick(tasks).id);
        else if (action === 11 && random(3) === 0) {
          if (random(2) && lists.length) await data.removeCollection(pick(lists).id);
          else if (boards.length) await data.removeBoard(pick(boards).id);
        }
      }
      for (let round = 0; round < 2; round++) for (const device of devices) await device.sync();
      const views = await Promise.all(devices.map((device) => device.view()));
      expect(views[1], `seed ${seed}`).toEqual(views[0]);
      expect(views[2], `seed ${seed}`).toEqual(views[0]);
      expect((await new LocalSync(devices[0].db).collectChanges()).changes.tasks).toEqual([]);
    }
  });
});
