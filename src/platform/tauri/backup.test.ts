import { beforeEach, expect, test, vi } from "vitest";
import { type DatabaseService } from "@/lib/db/dbClass";
import { backupBeforeLink } from "./backup";

const device = vi.hoisted(() => ({ isMobile: false, files: [] as string[] }));
vi.mock("@/lib/platform", () => ({ get isMobile() { return device.isMobile; } }));
vi.mock("@tauri-apps/api/path", () => ({
  appConfigDir: async () => "/config",
  join: async (...parts: string[]) => parts.join("/"),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: async (path: string) => device.files.includes(path),
}));

const data = (saved: boolean | null = true) =>
  ({
    copyTo: async (path: string) => { device.files.push(path); },
    createBackup: async () => saved,
  }) as unknown as DatabaseService;

beforeEach(() => {
  device.isMobile = false;
  device.files = [];
});

test("two copies made at the same time are two files", async () => {
  vi.spyOn(Date, "now").mockReturnValue(0);
  vi.useFakeTimers({ now: 0 });
  const paths = [await backupBeforeLink(data()), await backupBeforeLink(data())];
  vi.useRealTimers();
  expect(new Set(paths).size).toBe(2);
  expect(device.files).toEqual(paths);
});

test("on a phone, the user chooses where the copy goes, since they cannot open the app's folder", async () => {
  device.isMobile = true;
  expect(await backupBeforeLink(data(true))).toBe("");
  expect(await backupBeforeLink(data(null))).toBeNull();
  await expect(backupBeforeLink(data(false))).rejects.toThrow();
  expect(device.files).toEqual([]);
});
