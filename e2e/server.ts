import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

/** The real server, without its SSO: accounts and tokens are written directly in its database. */
export class RealServer {
  private constructor(
    readonly url: string,
    private dir: string,
    private process: ChildProcess,
  ) {}

  static async start(): Promise<RealServer> {
    const dir = mkdtempSync(path.join(tmpdir(), "yfokon-e2e-"));
    const url = `http://127.0.0.1:${await freePort()}`;
    const child = spawn(path.resolve("server/target/debug/yfokon-server"), {
      env: {
        PUBLIC_URL: url,
        LISTEN: url.slice("http://".length),
        DATA_DIR: dir,
        OIDC_ISSUER: "http://127.0.0.1:1",
        OIDC_CLIENT_ID: "x",
        OIDC_CLIENT_SECRET: "x",
        ALLOWED_EMAILS: "moi@exemple.fr",
      },
      stdio: ["ignore", "ignore", "inherit"],
    });
    for (let i = 0; i < 100; i++) {
      if (await fetch(`${url}/health`).then((r) => r.ok, () => false)) {
        return new RealServer(url, dir, child);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("The server did not start");
  }

  private db<T>(use: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(path.join(this.dir, "yfokon-server.db"), { timeout: 5000 });
    try {
      return use(db);
    } finally {
      db.close();
    }
  }

  addAccount(id: string) {
    this.db((db) =>
      db.prepare("INSERT INTO accounts (id, issuer, sub, email) VALUES (?, 'x', ?, 'moi@exemple.fr')").run(id, id),
    );
  }

  addToken(account: string, kind: "device" | "session" = "device"): string {
    const token = randomBytes(32).toString("hex");
    const hash = createHash("sha256").update(token).digest("hex");
    this.db((db) =>
      db.prepare(
        `INSERT INTO credentials (id, account_id, kind, token_hash, name, created_at, last_used_at)
         VALUES (?, ?, ?, ?, 'test', 0, 0)`,
      ).run(randomBytes(8).toString("hex"), account, kind, hash),
    );
    return token;
  }

  /** What restoring a backup does. */
  renewEpoch() {
    this.db((db) => db.prepare("UPDATE meta SET value = ? WHERE key = 'epoch'").run(randomBytes(8).toString("hex")));
  }

  stop() {
    this.process.kill();
    rmSync(this.dir, { recursive: true });
  }
}
