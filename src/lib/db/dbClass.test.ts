import { beforeEach, describe, expect, test, vi } from "vitest";
import { TestDb } from "@/test/sqlite";
import type { Task } from "../types/Task";
import { getExclusions, parseExclusions, setExclusions } from "../exclusions";
import { DatabaseService } from "./dbClass";

let db: TestDb;
let service: DatabaseService;
let listId: number;

async function row(table: string, id: number) {
  return (await db.select<any[]>(`SELECT * FROM ${table} WHERE id = ?`, [id]))[0];
}

async function addTask(name: string, order = 0): Promise<number> {
  await service.createTask({
    id: 0, collection_id: listId, task_order: order, names: name,
    descriptions: null, due_date: new Date("2026-01-02T10:00:00Z"), status: "pending",
  });
  return (await db.select<{ id: number }[]>("SELECT MAX(id) AS id FROM tasks"))[0].id;
}

function settle() {
  db.raw.exec(`
    UPDATE boards SET content_at = 1000, dirty = 0;
    UPDATE collections SET content_at = 1000, dirty = 0;
    UPDATE tasks SET content_at = 1000, status_at = 1000, position_at = 1000, dirty = 0;`);
}

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  db = new TestDb();
  service = await DatabaseService.open(db);
  listId = (await service.getAllCollections())[0].id;
});

describe("example data", () => {
  test("has its dates at 0, so that an unused database is recognizable", async () => {
    const dates = await db.select<{ at: number }[]>(
      `SELECT content_at AS at FROM boards UNION ALL SELECT content_at FROM collections
       UNION ALL SELECT MAX(content_at, status_at, position_at) FROM tasks`,
    );
    expect(dates.length).toBe(6);
    expect(dates.every(({ at }) => at === 0)).toBe(true);
  });

  test("keeps its order", async () => {
    expect((await service.getAllBoards()).map((b) => b.name)).toEqual([
      "Premier Onglet", "Deuxieme Onglet",
    ]);
  });

  test("is not created again in a linked database", async () => {
    db.raw.exec(`INSERT INTO sync_state (id, server_url, account_id) VALUES (1, 'https://s', 'a');
                 DELETE FROM boards;`);
    service = await DatabaseService.open(db);
    expect(await service.getAllBoards()).toEqual([]);
  });
});

describe("change tracking", () => {
  test("new rows get a uid, dates and are marked as changed", async () => {
    const task = await row("tasks", await addTask("Pain"));
    expect(task.uid).toMatch(/^[0-9a-f]{32}$/);
    expect(task.dirty).toBe(1);
    for (const key of ["created_at", "content_at", "status_at", "position_at"]) {
      expect(task[key]).toBeGreaterThan(Date.now() - 10_000);
    }
  });

  test("changing the title only touches content_at", async () => {
    const id = await addTask("Pain");
    settle();
    const task = (await service.getTaskById(id)) as Task;
    await service.updateTask({ ...task, names: "Pain complet" });
    const after = await row("tasks", id);
    expect(after.names).toBe("Pain complet");
    expect(after.content_at).toBeGreaterThan(1000);
    expect([after.status_at, after.position_at, after.dirty]).toEqual([1000, 1000, 1]);
  });

  test("saving a task without any change marks nothing", async () => {
    const id = await addTask("Pain");
    settle();
    const before = await row("tasks", id);
    const task = (await service.getTaskById(id)) as Task;
    await service.updateTask({ ...task, due_date: new Date(task.due_date!) });
    await service.setTaskStatus(id, "pending");
    expect(await row("tasks", id)).toEqual(before);
  });

  test("checking a task only touches status_at", async () => {
    const id = await addTask("Pain");
    settle();
    await service.setTaskStatus(id, "done");
    const after = await row("tasks", id);
    expect(after.status).toBe("done");
    expect(after.status_at).toBeGreaterThan(1000);
    expect([after.content_at, after.position_at, after.dirty]).toEqual([1000, 1000, 1]);
  });

  test("reordering only touches position_at of the tasks that moved", async () => {
    const a = await addTask("A", 5);
    const b = await addTask("B", 6);
    settle();
    await service.updateTasksOrder(listId, [
      { id: a, task_order: 5 },
      { id: b, task_order: 9 },
    ]);
    expect((await row("tasks", a)).dirty).toBe(0);
    const moved = await row("tasks", b);
    expect(moved.task_order).toBe(9);
    expect(moved.position_at).toBeGreaterThan(1000);
    expect([moved.content_at, moved.status_at, moved.dirty]).toEqual([1000, 1000, 1]);
  });

  test("a date always increases, even when the clock goes back", async () => {
    const id = await addTask("Pain");
    const future = Date.now() + 3_600_000;
    db.raw.exec(`UPDATE tasks SET status_at = ${future}`);
    await service.setTaskStatus(id, "done");
    expect((await row("tasks", id)).status_at).toBe(future + 1);
  });

  test("tabs and lists are tracked too", async () => {
    settle();
    const board = (await service.getAllBoards())[0];
    const list = (await service.getAllCollections())[0];
    await service.updateBoard(board);
    await service.updateCollection(list);
    expect((await row("boards", board.id)).dirty).toBe(0);
    expect((await row("collections", list.id)).dirty).toBe(0);
    await service.updateBoard({ ...board, color: "#fff" });
    await service.updateCollection({ ...list, names: "Courses" });
    expect((await row("boards", board.id)).content_at).toBeGreaterThan(1000);
    expect((await row("collections", list.id)).content_at).toBeGreaterThan(1000);
  });
});

describe("deletions", () => {
  test("are not recorded without an account", async () => {
    await service.removeBoard((await service.getAllBoards())[0].id);
    expect(await db.select("SELECT * FROM sync_deletions")).toEqual([]);
  });

  test("record only the deleted item once linked, not what it contained", async () => {
    db.raw.exec("INSERT INTO sync_state (id, server_url, account_id) VALUES (1, 'https://s', 'a')");
    const board = (await service.getAllBoards())[0];
    const { uid } = await row("boards", board.id);
    await service.removeBoard(board.id);
    expect(await db.select("SELECT * FROM sync_deletions")).toEqual([{ uid, kind: "board" }]);
    expect(await service.getAllTasks()).toEqual([]);
  });
});

describe("exclusions", () => {
  const from = new Date("2026-01-01T00:00:00Z");

  test("are saved even when the option does not exist yet", async () => {
    await setExclusions(service, "notifications", ["b", "a", "a"]);
    expect(await getExclusions(service, "notifications")).toEqual(["a", "b"]);
    await setExclusions(service, "notifications", []);
    expect(await getExclusions(service, "notifications")).toEqual([]);
  });

  test("leave out the due tasks of an excluded list or tab", async () => {
    await addTask("Mine");
    const otherBoard = (await service.getAllBoards())[1];
    const otherList = await service.createCollection({ id: 0, board_id: otherBoard.id, names: "Autre", color: null });
    await service.createTask({
      id: 0, collection_id: otherList, task_order: 0, names: "Other",
      descriptions: null, due_date: new Date("2026-01-03T10:00:00Z"), status: "pending",
    });
    const names = async (excluded: string[]) =>
      (await service.getTasksDue(from, null, -1, excluded)).map((task) => task.names);
    const list = await row("collections", listId);
    const board = await row("boards", list.board_id);

    expect(await names([])).toContain("Other");
    expect(await names([list.uid])).toEqual(["Other"]);
    expect(await names([board.uid])).toEqual(["Other"]);
    expect(await names([otherBoard.uid!])).not.toContain("Other");
  });

  test("ignore an unreadable option", () => {
    expect(parseExclusions("not json")).toEqual([]);
    expect(parseExclusions('{"a":1}')).toEqual([]);
    expect(parseExclusions('["a", 2]')).toEqual(["a"]);
  });
});
