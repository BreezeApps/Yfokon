import { describe, expect, test } from "vitest";
import { Api, ApiFailure } from "./api";

const api = (answer: () => Response | Promise<Response>) =>
  new Api("https://s", "token", async () => answer());

async function failure(answer: () => Response | Promise<Response>) {
  const error = await api(answer).me().catch((e) => e);
  expect(error).toBeInstanceOf(ApiFailure);
  return (error as ApiFailure).reason;
}

describe("Api", () => {
  test("sends the token to the right address", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const client = new Api("https://s", "abc", async (url, init) => {
      calls.push([url, init]);
      return Response.json({ account_id: "a", email: "e", rev: 0, empty: true });
    });
    expect((await client.me()).account_id).toBe("a");
    expect(calls[0][0]).toBe("https://s/api/me");
    expect(new Headers(calls[0][1]!.headers).get("authorization")).toBe("Bearer abc");
  });

  test("sends no token header with a browser session", async () => {
    const client = new Api("", null, async (_, init) => {
      expect(new Headers(init!.headers).has("authorization")).toBe(false);
      return Response.json({});
    });
    await client.me();
  });

  test("names each kind of failure", async () => {
    expect(await failure(() => { throw new TypeError("network"); })).toBe("unreachable");
    expect(await failure(() => Response.json({}, { status: 401 }))).toBe("unauthorized");
    expect(await failure(() => Response.json({}, { status: 403 }))).toBe("forbidden");
    expect(await failure(() => Response.json({}, { status: 426 }))).toBe("outdated");
    expect(await failure(() => new Response("<html>", { status: 413 }))).toBe("too_large");
    expect(await failure(() => Response.json({}, { status: 500 }))).toBe("server");
  });

  test("the HTML page of a proxy is not an answer", async () => {
    expect(await failure(() => new Response("<html>login</html>", { status: 200 }))).toBe("unreachable");
    expect(await failure(() => new Response("<html>", { status: 502 }))).toBe("unreachable");
    expect(await failure(() => new Response("<html>", { status: 401 }))).toBe("unreachable");
  });
});
