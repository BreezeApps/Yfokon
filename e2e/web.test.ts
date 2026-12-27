import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { Api, GuestApi, type Fetch } from "@/lib/sync/api";
import { RemoteStore } from "@/platform/web/remoteStore";
import { RealServer } from "./server";

let server: RealServer;
let count = 0;
beforeAll(async () => { server = await RealServer.start(); });
afterAll(() => server?.stop());

describe("web data", () => {
  let web: RemoteStore;
  let other: RemoteStore;
  let online: boolean;
  let failures: string[];

  beforeEach(async () => {
    const account = `web-${count++}`;
    server.addAccount(account);
    online = true;
    failures = [];
    const flaky: Fetch = (url, init) => {
      if (!online) throw new TypeError("offline");
      return fetch(url, init);
    };
    web = new RemoteStore(new Api(server.url, server.addToken(account), flaky), (reason) => failures.push(reason));
    other = new RemoteStore(new Api(server.url, server.addToken(account), fetch), () => {});
    await web.refresh();
  });

  async function fill() {
    const board = await web.createBoard({ id: 0, name: "Maison", color: "#fff" });
    const list = await web.createCollection({ id: 0, board_id: board, names: "Courses", color: null });
    for (const [i, name] of ["Pain", "Lait"].entries()) {
      await web.createTask({
        id: 0, collection_id: list, task_order: i, names: name, descriptions: null,
        due_date: new Date("2026-01-02T10:00:00Z"), status: "pending",
      });
    }
    await other.refresh();
    return { board, list };
  }

  test("an unused account is empty, without examples", async () => {
    expect(await web.getAllBoards()).toEqual([]);
  });

  test("another device sees what is created", async () => {
    const { board } = await fill();
    expect(await web.getBoardById(board)).toMatchObject({ name: "Maison", color: "#fff" });
    const [seen] = await other.getAllBoards();
    const [list] = await other.getCollectionsByBoard(seen.id);
    expect((await other.getTasksByCollection(list.id)).map((t) => [t.names, t.due_date]))
      .toEqual([["Pain", "2026-01-02T10:00:00.000Z"], ["Lait", "2026-01-02T10:00:00.000Z"]]);
  });

  test("a new title here and a check elsewhere are both kept", async () => {
    const { board } = await fill();
    const [mine] = await web.getTasksByBoard(board);
    const [theirs] = await other.getTasksByBoard((await other.getAllBoards())[0].id);
    await other.setTaskStatus(theirs.id, "done");
    await web.updateTask({ ...mine, names: "Pain complet" });
    expect(await web.getTaskById(mine.id)).toMatchObject({ names: "Pain complet", status: "done" });
  });

  test("moves, reorders and keeps the numeric ids", async () => {
    const { board, list } = await fill();
    const second = await web.createCollection({ id: 0, board_id: board, names: "Fait", color: null });
    const [bread, milk] = await web.getTasksByCollection(list);
    await web.updateTasksOrder(second, [{ id: milk.id, task_order: 0 }, { id: bread.id, task_order: 1 }]);
    expect((await web.getTasksByCollection(second)).map((t) => t.id)).toEqual([milk.id, bread.id]);
    expect(await web.getTasksByCollection(list)).toEqual([]);
  });

  test("deleting a tab deletes what it holds", async () => {
    const { board, list } = await fill();
    await web.removeBoard(board);
    expect(await web.getAllBoards()).toEqual([]);
    expect(await web.getTasksByCollection(list)).toEqual([]);
    expect(await other.refresh()).toBe(true);
    expect(await other.getAllBoards()).toEqual([]);
  });

  test("saving without any change sends nothing", async () => {
    const { board } = await fill();
    const [task] = await web.getTasksByBoard(board);
    online = false;
    await web.updateTask({ ...task });
    await web.setTaskStatus(task.id, "pending");
    await web.updateBoard((await web.getAllBoards())[0]);
    expect(failures).toEqual([]);
  });

  test("a change that cannot be sent is not shown, and is reported", async () => {
    const { board } = await fill();
    const [task] = await web.getTasksByBoard(board);
    online = false;
    await expect(web.setTaskStatus(task.id, "done")).rejects.toThrow();
    expect(failures).toEqual(["unreachable"]);
    expect((await web.getTaskById(task.id))!.status).toBe("pending");
    online = true;
    await web.setTaskStatus(task.id, "done");
    expect((await web.getTaskById(task.id))!.status).toBe("done");
  });

  test("a refresh says whether something changed", async () => {
    await fill();
    expect(await web.refresh()).toBe(false);
    await other.createBoard({ id: 0, name: "Autre", color: null });
    expect(await web.refresh()).toBe(true);
    expect((await web.getAllBoards()).map((b) => b.name)).toEqual(["Maison", "Autre"]);
  });

  test("a restored server is read again from the start", async () => {
    const { board } = await fill();
    server.renewEpoch();
    const [task] = await web.getTasksByBoard(board);
    await web.setTaskStatus(task.id, "done");
    expect((await web.getTaskById(task.id))!.status).toBe("done");
    expect((await web.getAllBoards()).length).toBe(1);
  });

  test("a visitor with a public link only sees the shared tab", async () => {
    const { board } = await fill();
    await web.createBoard({ id: 0, name: "Privé", color: null });
    const { uid } = (await web.getBoardById(board))!;
    const owner = new Api(server.url, server.addToken(`web-${count - 1}`), fetch);
    const { link } = await owner.setLink(uid!, "public", "edit");
    const token = link!.url.split("#share=")[1];

    const visitorFailures: string[] = [];
    const visitor = new RemoteStore(new GuestApi(server.url, token, fetch), (reason) => visitorFailures.push(reason));
    await visitor.refresh();
    const [seen, ...others] = await visitor.getAllBoards();
    expect([seen.name, others]).toEqual(["Maison", []]);
    const [task] = await visitor.getTasksByBoard(seen.id);
    await visitor.setTaskStatus(task.id, "done");
    await web.refresh();
    expect((await web.getTasksByBoard(board))[0].status).toBe("done");

    // The link no longer allows changes: the page shows what the server kept
    await owner.setLink(uid!, "public", "read");
    await visitor.setTaskStatus(task.id, "pending");
    expect((await visitor.getTaskById(task.id))!.status).toBe("done");
    await owner.removeLink(uid!);
    await expect(visitor.setTaskStatus(task.id, "pending")).rejects.toThrow();
    expect(visitorFailures).toEqual(["expired"]);
  });

  test("tabs created in the same millisecond keep their order", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    for (const name of ["A", "B", "C", "D"]) await web.createBoard({ id: 0, name, color: null });
    vi.mocked(Date.now).mockRestore();
    expect((await web.getAllBoards()).map((b) => b.name)).toEqual(["A", "B", "C", "D"]);
  });
});
