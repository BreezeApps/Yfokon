import { beforeEach, describe, expect, test, vi } from "vitest";
import { TestDb } from "@/test/sqlite";
import { DatabaseService } from "../db/dbClass";
import { LocalSync } from "./localSync";
import { syncOnce } from "./engine";
import type { RemoteTask, SyncRequest, SyncResponse } from "./protocol";

let db: TestDb;
let service: DatabaseService;
let sync: LocalSync;

function answer(changes: Partial<SyncResponse> = {}): SyncResponse {
  return {
    protocol: 1, epoch: "e", cursor: 1, reset: false,
    boards: [], collections: [], tasks: [], deletions: [], ...changes,
  };
}

const remoteBoard = { uid: "b", name: "Maison", color: null, created_at: 5, content_at: 100 };
const remoteList = { uid: "l", board_uid: "b", names: "Courses", color: null, created_at: 5, content_at: 100 };
const remoteTask: RemoteTask = {
  uid: "t", collection_uid: "l", task_order: 0, names: "Pain", descriptions: null, due_date: null,
  status: "pending", created_at: 5, content_at: 100, status_at: 100, position_at: 100,
};
const filled = () => answer({ boards: [remoteBoard], collections: [remoteList], tasks: [remoteTask] });
const nothing = { boards: [], collections: [], tasks: [], deletions: [] };

async function theTask(): Promise<any> {
  return (await db.select<any[]>("SELECT * FROM tasks WHERE uid = 't'"))[0];
}

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  db = new TestDb();
  service = await DatabaseService.open(db);
  // Linked to an account, and empty
  db.raw.exec("DELETE FROM boards; INSERT INTO sync_state (id, server_url, account_id) VALUES (1, 'https://s', 'a')");
  sync = new LocalSync(db);
});

describe("applying changes", () => {
  test("creates what another device made", async () => {
    await sync.applyChanges(await sync.collectChanges(), filled());
    const [board] = await service.getAllBoards();
    expect(board.name).toBe("Maison");
    const [list] = await service.getCollectionsByBoard(board.id);
    const [task] = await service.getTasksByCollection(list.id);
    expect(task.names).toBe("Pain");
    expect(await sync.getState()).toMatchObject({ epoch: "e", cursor: 1 });
    expect((await sync.collectChanges()).changes).toEqual(nothing);
  });

  test("keeps the numeric ids when a row is updated", async () => {
    await sync.applyChanges(await sync.collectChanges(), filled());
    const { id } = await theTask();
    await sync.applyChanges(await sync.collectChanges(), answer({
      tasks: [{ ...remoteTask, names: "Lait", content_at: 200 }],
    }));
    expect(await theTask()).toMatchObject({ id, names: "Lait" });
  });

  test("an unchanged row takes the state of the server, even with an older date", async () => {
    await sync.applyChanges(await sync.collectChanges(), filled());
    db.raw.exec("UPDATE tasks SET names = 'Local', content_at = 9999, dirty = 0");
    await sync.applyChanges(await sync.collectChanges(), filled());
    expect(await theTask()).toMatchObject({ names: "Pain", content_at: 100 });
  });

  test("a change made during the exchange is kept and sent next time", async () => {
    await sync.applyChanges(await sync.collectChanges(), filled());
    const { id } = await theTask();
    await service.updateTask({ ...(await service.getTaskById(id))!, names: "Avant" });
    const sent = await sync.collectChanges();
    await service.setTaskStatus(id, "done");
    // Meanwhile, the server answers with the row it received, moved by another device
    await sync.applyChanges(sent, answer({
      cursor: 2, tasks: [{ ...sent.changes.tasks[0], task_order: 7, position_at: 300 }],
    }));
    expect(await theTask()).toMatchObject({ names: "Avant", status: "done", task_order: 7 });
    expect((await sync.collectChanges()).changes.tasks[0]).toMatchObject({ status: "done", task_order: 7 });
  });

  test("a deletion made during the exchange is not undone", async () => {
    await sync.applyChanges(await sync.collectChanges(), filled());
    const sent = await sync.collectChanges();
    await service.removeTask((await theTask()).id);
    await sync.applyChanges(sent, filled());
    expect(await theTask()).toBeUndefined();
    expect((await sync.collectChanges()).changes.deletions).toEqual([{ kind: "task", uid: "t" }]);
  });

  test("remote deletions are applied and not sent back", async () => {
    await sync.applyChanges(await sync.collectChanges(), filled());
    await sync.applyChanges(await sync.collectChanges(), answer({ deletions: [
      { kind: "task", uid: "t" }, { kind: "collection", uid: "l" }, { kind: "board", uid: "b" },
    ] }));
    expect(await service.getAllBoards()).toEqual([]);
    expect((await sync.collectChanges()).changes).toEqual(nothing);
  });

  test("a task moved elsewhere survives the deletion of its old list", async () => {
    await sync.applyChanges(await sync.collectChanges(), filled());
    await sync.applyChanges(await sync.collectChanges(), answer({
      collections: [{ ...remoteList, uid: "l2" }],
      tasks: [{ ...remoteTask, collection_uid: "l2", position_at: 200 }],
      deletions: [{ kind: "collection", uid: "l" }],
    }));
    expect((await theTask()).names).toBe("Pain");
  });

  test("a crash at any write loses nothing once replayed", async () => {
    for (let stopAt = 1; ; stopAt++) {
      db.raw.exec("DELETE FROM boards; DELETE FROM sync_deletions; UPDATE sync_state SET cursor = 0");
      const sent = await sync.collectChanges();
      let writes = 0;
      db.beforeExecute = () => {
        if (++writes === stopAt) throw new Error("crash");
      };
      const crashed = await sync.applyChanges(sent, filled()).then(() => false, () => true);
      db.beforeExecute = null;
      if (!crashed) break;
      expect((await sync.getState())!.cursor).toBe(0);
      await sync.applyChanges(await sync.collectChanges(), filled());
      expect((await theTask()).names).toBe("Pain");
    }
  });
});

describe("collecting changes", () => {
  test("sends shared ids only, never the numeric ones", async () => {
    const board = await service.createBoard({ id: 0, name: "B", color: null });
    const list = await service.createCollection({ id: 0, board_id: board, names: "L", color: null });
    await service.createTask({
      id: 0, collection_id: list, task_order: 0, names: "T", descriptions: null, due_date: null, status: "pending",
    });
    const { changes } = await sync.collectChanges();
    expect(changes.collections[0].board_uid).toBe(changes.boards[0].uid);
    expect(changes.tasks[0].collection_uid).toBe(changes.collections[0].uid);
    for (const key of ["id", "collection_id", "dirty"]) expect(changes.tasks[0]).not.toHaveProperty(key);
  });

  test("old rows with an unknown status are sent as pending", async () => {
    await sync.applyChanges(await sync.collectChanges(), filled());
    db.raw.exec("UPDATE tasks SET status = NULL, dirty = 1");
    expect((await sync.collectChanges()).changes.tasks[0].status).toBe("pending");
  });
});

describe("syncOnce", () => {
  test("says whether something new arrived", async () => {
    expect(await syncOnce(sync, async () => filled())).toBe(true);
    await service.setTaskStatus((await theTask()).id, "done");
    const echo = async (request: SyncRequest) => answer({ ...request, cursor: 2 });
    expect(await syncOnce(sync, echo)).toBe(false);
    expect((await sync.collectChanges()).changes).toEqual(nothing);
  });

  test("sends everything again when the server asks for it", async () => {
    await syncOnce(sync, async () => filled());
    const requests: SyncRequest[] = [];
    await syncOnce(sync, async (request) => {
      requests.push(request);
      return requests.length === 1
        ? answer({ reset: true, epoch: "e2", cursor: 0 })
        : answer({ ...request, epoch: "e2", cursor: 1 });
    });
    expect(requests.length).toBe(2);
    expect(requests[1]).toMatchObject({ epoch: "e2", cursor: 0 });
    expect(requests[1].tasks.length).toBe(1);
  });

  test("gives up when the server keeps asking to start again", async () => {
    await expect(syncOnce(sync, async () => answer({ reset: true }))).rejects.toThrow();
  });

  test("a failed exchange changes nothing", async () => {
    await syncOnce(sync, async () => filled());
    await service.setTaskStatus((await theTask()).id, "done");
    await expect(syncOnce(sync, async () => { throw new Error("offline"); })).rejects.toThrow("offline");
    expect((await sync.collectChanges()).changes.tasks.length).toBe(1);
  });
});

test("a big first sync does not block the database for long", async () => {
  db.raw.exec(`INSERT INTO boards (id, uid, name) VALUES (1000, 'gb', 'Grand');
    INSERT INTO collections (id, uid, board_id, names) VALUES (1000, 'gl', 1000, 'Grande');
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000)
    INSERT INTO tasks (uid, collection_id, names, status, task_order, dirty)
      SELECT 'g' || i, 1000, 'Tache', 'pending', i, 1 FROM n;`);
  const collected = await sync.collectChanges();
  expect(collected.changes.tasks.length).toBe(5000);
  const start = performance.now();
  await sync.applyChanges(collected, answer());
  // Other writes fail after 5 s. This took 3 s on a PC when it was quadratic, now a few ms
  expect(performance.now() - start).toBeLessThan(1000);
  expect((await sync.collectChanges()).changes.tasks).toEqual([]);
});
