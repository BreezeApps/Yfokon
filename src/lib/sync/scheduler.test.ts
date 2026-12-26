import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Scheduler } from "./scheduler";

let runs: number;
let scheduler: Scheduler;
let finish: (() => void) | null;
let slow: boolean;

beforeEach(() => {
  vi.useFakeTimers();
  runs = 0;
  slow = false;
  finish = null;
  scheduler = new Scheduler(() => {
    runs++;
    return slow ? new Promise<void>((resolve) => { finish = resolve; }) : Promise.resolve();
  });
});
afterEach(() => {
  scheduler.stop();
  vi.useRealTimers();
});
const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("Scheduler", () => {
  test("syncs at the start, then every 30 seconds", async () => {
    scheduler.start(true);
    await after(0);
    expect(runs).toBe(1);
    await after(29_000);
    expect(runs).toBe(1);
    await after(1_000);
    expect(runs).toBe(2);
  });

  test("one second after the last of several changes", async () => {
    scheduler.start(true);
    await after(0);
    for (let i = 0; i < 3; i++) {
      scheduler.changed();
      await after(500);
    }
    expect(runs).toBe(1);
    await after(500);
    expect(runs).toBe(2);
  });

  test("at once when the app goes to the background with a pending change", async () => {
    scheduler.start(true);
    await after(0);
    scheduler.changed();
    scheduler.setVisible(false);
    await after(0);
    expect(runs).toBe(2);
    await after(5_000);
    expect(runs).toBe(2);
  });

  test("every 5 minutes in the background, and at once when it comes back", async () => {
    scheduler.start(true);
    await after(0);
    scheduler.setVisible(false);
    await after(299_000);
    expect(runs).toBe(1);
    await after(1_000);
    expect(runs).toBe(2);
    scheduler.setVisible(true);
    await after(0);
    expect(runs).toBe(3);
  });

  test("never two at a time: a request during a sync runs after it", async () => {
    slow = true;
    scheduler.start(true);
    await after(0);
    scheduler.changed();
    scheduler.changed();
    await after(60_000);
    expect(runs).toBe(1);
    slow = false;
    finish!();
    await after(0);
    expect(runs).toBe(2);
    await after(0);
    expect(runs).toBe(2);
  });

  test("a failure does not stop the next ones", async () => {
    scheduler = new Scheduler(async () => { runs++; throw new Error("offline"); });
    scheduler.start(true);
    await after(30_000);
    expect(runs).toBe(2);
  });

  test("does nothing once stopped", async () => {
    scheduler.start(true);
    await after(0);
    scheduler.changed();
    scheduler.stop();
    await after(600_000);
    expect(runs).toBe(1);
  });
});
