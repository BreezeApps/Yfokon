import { describe, expect, test } from "vitest";
import { ApiFailure, type Fetch } from "./api";
import { login, toServerUrl } from "./login";

describe("server address", () => {
  test("accepts what people type", () => {
    expect(toServerUrl(" taches.exemple.fr ")).toBe("https://taches.exemple.fr");
    expect(toServerUrl("https://taches.exemple.fr/link?id=3")).toBe("https://taches.exemple.fr");
    expect(toServerUrl("taches.exemple.fr:8443/")).toBe("https://taches.exemple.fr:8443");
    expect(toServerUrl("http://localhost:8080")).toBe("http://localhost:8080");
  });

  test("refuses anything that is not secure or not an address", () => {
    for (const bad of ["", "http://taches.exemple.fr", "ftp://x.fr", "pas une adresse", "javascript:alert(1)"]) {
      expect(toServerUrl(bad), bad).toBeNull();
    }
  });
});

describe("login", () => {
  const link = { id: "i", secret: "s", code: "042137", url: "https://s/link?id=i" };
  const pending = () => Response.json({ status: "pending" }, { status: 202 });
  const start = (answers: (() => Response)[], signal?: AbortSignal) => {
    const events: string[] = [];
    const fetch: Fetch = async (url, init) => {
      if (url.endsWith("/api/link")) return Response.json(link);
      expect(JSON.parse(init!.body as string)).toEqual({ id: "i", secret: "s" });
      return answers.shift()!();
    };
    const result = login({
      fetch, serverUrl: "https://s", deviceName: "PC", signal: signal ?? new AbortController().signal,
      onCode: (code) => events.push(`code ${code}`),
      openUrl: async (url) => { events.push(`open ${url}`); },
      wait: async () => { events.push("wait"); },
    });
    return { result, events };
  };

  test("shows the code, opens the browser, then waits for the token", async () => {
    const { result, events } = start([
      pending, () => Response.json({ token: "t", email: "e", account_id: "a" }),
    ]);
    expect(await result).toEqual({ token: "t", email: "e", account_id: "a" });
    expect(events).toEqual(["code 042137", "open https://s/link?id=i", "wait", "wait"]);
  });

  test("a short network failure does not cancel it", async () => {
    const { result } = start([
      () => { throw new TypeError("network"); },
      () => Response.json({ token: "t", email: "e", account_id: "a" }),
    ]);
    expect((await result).token).toBe("t");
  });

  test("an expired request stops it", async () => {
    const { result } = start([() => Response.json({ error: "not_found" }, { status: 404 })]);
    await expect(result).rejects.toMatchObject({ reason: "expired" });
  });

  test("never opens an address of another site", async () => {
    link.url = "https://evil.fr/link?id=i";
    const { result, events } = start([]);
    await expect(result).rejects.toBeInstanceOf(ApiFailure);
    expect(events.some((event) => event.startsWith("open"))).toBe(false);
    link.url = "https://s/link?id=i";
  });

  test("the user can cancel", async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(start([pending, pending], abort.signal).result).rejects.toThrow();
  });
});
