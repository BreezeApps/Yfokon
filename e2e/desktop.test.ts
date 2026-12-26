import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Api } from "@/lib/sync/api";
import { RealServer } from "./server";

// Opens real windows. Needs: pnpm tauri build --debug --no-bundle
const enabled = process.env.YFOKON_DESKTOP === "1";

let server: RealServer;
let home: string;
let app: ChildProcess | null = null;
let output = "";

beforeAll(async () => {
  if (enabled) server = await RealServer.start();
  home = mkdtempSync(path.join(tmpdir(), "yfokon-desktop-"));
});
afterAll(async () => {
  await stop();
  server?.stop();
  rmSync(home, { recursive: true, force: true });
});

/** Starts the app with its own folders, away from the data of the person running the test. */
function start() {
  app = spawn(path.resolve("src-tauri/target/debug/yfokon"), {
    env: {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: path.join(home, "config"),
      XDG_DATA_HOME: path.join(home, "data"),
      XDG_CACHE_HOME: path.join(home, "cache"),
    },
  });
  for (const stream of [app.stdout!, app.stderr!]) stream.on("data", (text) => { output += text; });
}

async function stop() {
  if (!app) return;
  const ended = new Promise((resolve) => app!.once("exit", resolve));
  app.kill();
  await ended;
  app = null;
}

test.skipIf(!enabled)("the real app migrates an old database, then syncs it", async () => {
  const id = "fr.breezeapps.yfokon";
  for (const dir of ["config", "data"]) mkdirSync(path.join(home, dir, id), { recursive: true });
  const file = path.join(home, "config", id, "Yfokon.yfdb");
  const config = path.join(home, "data", id, "config.json");
  const db = new DatabaseSync(file, { timeout: 5000 });
  db.exec(`
    CREATE TABLE options (id INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL, value TEXT NOT NULL);
    CREATE TABLE boards (id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT);
    CREATE TABLE collections (id INTEGER PRIMARY KEY, board_id INTEGER, names TEXT NOT NULL, color TEXT,
      FOREIGN KEY (board_id) REFERENCES boards(id) ON UPDATE CASCADE ON DELETE CASCADE);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, collection_id INTEGER, task_order INTEGER NOT NULL,
      names TEXT, descriptions TEXT, due_date TEXT, status TEXT,
      FOREIGN KEY (collection_id) REFERENCES collections(id) ON UPDATE CASCADE ON DELETE CASCADE);
    INSERT INTO options (key, value) VALUES ('version', '0.8.0'), ('firstStart', 'false');
    INSERT INTO boards VALUES (1, 'Maison', NULL);
    INSERT INTO collections VALUES (1, 1, 'Courses', NULL);
    INSERT INTO tasks VALUES (1, 1, 0, 'Pain', NULL, NULL, 'pending');
  `);
  writeFileSync(config, JSON.stringify({ dbFolder: file, notifications: false }));

  const until = (check: () => void | Promise<void>) =>
    vi.waitFor(check, { timeout: 20_000, interval: 250 }).catch((e) => {
      throw new Error(`${e}\nApp output:\n${output}`);
    });

  start();
  await until(() => {
    expect(db.prepare("SELECT value FROM options WHERE key = 'version'").get()).toEqual({ value: "1.1.0" });
  });
  expect(db.prepare("SELECT names, status, length(uid) AS uid FROM tasks").get())
    .toEqual({ names: "Pain", status: "pending", uid: 32 });
  await stop();

  server.addAccount("bureau");
  db.prepare("INSERT INTO sync_state (id, server_url, account_id) VALUES (1, ?, 'bureau')").run(server.url);
  writeFileSync(config, JSON.stringify({
    dbFolder: file, notifications: false,
    syncLogin: { serverUrl: server.url, token: server.addToken("bureau"), email: "moi@exemple.fr", accountId: "bureau" },
  }));
  start();

  const phone = new Api(server.url, server.addToken("bureau"), fetch);
  const ask = (changes = {}) => phone.sync({
    protocol: 1, epoch: "", cursor: 0, boards: [], collections: [], tasks: [], deletions: [], ...changes,
  });
  await until(async () => expect((await ask()).tasks.map((t) => t.names)).toEqual(["Pain"]));

  // Checked on the phone: the open app notices by itself
  const [task] = (await ask()).tasks;
  await ask({ tasks: [{ ...task, status: "done", status_at: Date.now() }] });
  await vi.waitFor(() => {
    expect(db.prepare("SELECT status FROM tasks").get()).toEqual({ status: "done" });
  }, { timeout: 40_000, interval: 500 });
  db.close();
}, 100_000);
