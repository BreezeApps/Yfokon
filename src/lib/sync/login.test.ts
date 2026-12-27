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
  const link: Record<string, string> = { id: "i", secret: "s", url: "https://s/link?id=i" };
  const token = { token: "t", email: "e", account_id: "a" };
  const start = (answers: (() => Response)[], signal?: AbortSignal, back = async () => "g") => {
    const events: string[] = [];
    const fetch: Fetch = async (url, init) => {
      const body = JSON.parse(init!.body as string);
      if (url.endsWith("/api/link")) {
        expect(body).toEqual({ device_name: "PC", return_to: "5000" });
        return Response.json(link);
      }
      expect(body).toEqual({ id: "i", secret: "s", grant: "g" });
      return answers.shift()!();
    };
    const result = login({
      fetch, serverUrl: "https://s", deviceName: "PC", signal: signal ?? new AbortController().signal,
      listen: async () => ({
        returnTo: "5000",
        wait: (id) => { events.push(`listen ${id}`); return back(); },
        stop: () => { events.push("stop"); },
      }),
      openUrl: async (url) => { events.push(`open ${url}`); },
      wait: async () => { events.push("wait"); },
    });
    return { result, events };
  };

  test("opens the browser, and gets the token when it comes back", async () => {
    const { result, events } = start([() => Response.json(token)]);
    expect(await result).toEqual(token);
    expect(events).toEqual(["listen i", "open https://s/link?id=i", "stop"]);
  });

  test("a short network failure does not cancel it, a long one does", async () => {
    const offline = () => { throw new TypeError("network"); };
    expect(await start([offline, () => Response.json(token)]).result).toEqual(token);
    await expect(start(Array(5).fill(offline)).result).rejects.toMatchObject({ reason: "unreachable" });
  });

  test("an expired request stops it", async () => {
    const { result, events } = start([() => Response.json({ error: "not_found" }, { status: 404 })]);
    await expect(result).rejects.toMatchObject({ reason: "expired" });
    expect(events[events.length - 1]).toBe("stop");
  });

  test("never opens an address of another site", async () => {
    link.url = "https://evil.fr/link?id=i";
    const { result, events } = start([]);
    await expect(result).rejects.toBeInstanceOf(ApiFailure);
    expect(events).toEqual(["stop"]);
    link.url = "https://s/link?id=i";
  });

  test("a server that still wants a code must be updated", async () => {
    link.code = "042137";
    await expect(start([]).result).rejects.toMatchObject({ reason: "outdated" });
    delete link.code;
  });

  test("the user can cancel while the browser is open", async () => {
    const abort = new AbortController();
    const { result, events } = start([], abort.signal, () => new Promise(() => {}));
    await new Promise((resolve) => setTimeout(resolve, 5));
    abort.abort();
    await expect(result).rejects.toThrow();
    expect(events[events.length - 1]).toBe("stop");
  });
});
