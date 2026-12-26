import type { SyncRequest, SyncResponse } from "./protocol";

export type FailureReason =
  | "unreachable"
  | "unauthorized"
  | "forbidden"
  | "outdated"
  | "too_large"
  | "expired"
  | "server";

/** A request that failed, with a reason that the interface can explain. */
export class ApiFailure extends Error {
  constructor(
    readonly reason: FailureReason,
    details = "",
  ) {
    super(details ? `${reason}: ${details}` : reason);
    this.name = "ApiFailure";
  }
}

const REASONS: Record<number, FailureReason> = {
  401: "unauthorized",
  403: "forbidden",
  404: "expired",
  426: "outdated",
};

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Given once to an app that the user has just linked. */
export type Token = { token: string; email: string; account_id: string };

export type Account = {
  account_id: string;
  email: string;
  /** 0 when the account has never held any data. */
  rev: number;
  empty: boolean;
};

export type Device = {
  id: string;
  name: string;
  created_at: number;
  last_used_at: number;
  current: boolean;
};

const TIMEOUT = 30_000;

export class Api {
  /** @param token - `null` in a browser, where a cookie identifies the user. */
  constructor(
    readonly serverUrl: string,
    private token: string | null,
    private fetch: Fetch,
  ) {}

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (this.token !== null) headers.Authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let response: Response;
    try {
      response = await this.fetch(this.serverUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch (e) {
      throw new ApiFailure("unreachable", String(e));
    }
    if (response.status === 413) throw new ApiFailure("too_large");
    if (response.status === 204) return undefined as T;
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      // A proxy in front of the server answered in its place
      throw new ApiFailure("unreachable", `HTTP ${response.status}`);
    }
    if (!response.ok) {
      throw new ApiFailure(
        REASONS[response.status] ?? "server",
        `HTTP ${response.status}`,
      );
    }
    return data as T;
  }

  me() {
    return this.request<Account>("GET", "/api/me");
  }

  sync(request: SyncRequest) {
    return this.request<SyncResponse>("POST", "/api/sync", request);
  }

  devices() {
    return this.request<Device[]>("GET", "/api/devices");
  }

  revokeDevice(id: string) {
    return this.request<void>("DELETE", `/api/devices/${id}`);
  }
}
