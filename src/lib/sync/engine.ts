import { type LocalSync } from "./localSync";
import {
  PROTOCOL,
  type Changes,
  type SyncRequest,
  type SyncResponse,
} from "./protocol";

export type SendChanges = (request: SyncRequest) => Promise<SyncResponse>;

/** Whether the answer holds anything else than what was just sent. */
function hasNews(sent: Changes, received: Changes): boolean {
  return (["boards", "collections", "tasks", "deletions"] as const).some((key) => {
    const known = new Map(sent[key].map((row) => [row.uid, row]));
    return received[key].some((row) => {
      const mine = known.get(row.uid) as Record<string, unknown> | undefined;
      return (
        !mine ||
        Object.entries(row).some(([name, value]) => mine[name] !== value)
      );
    });
  });
}

/**
 * Sends the local changes and applies those of the other devices.
 * @returns Whether the interface has something new to show.
 */
export async function syncOnce(
  local: LocalSync,
  send: SendChanges,
): Promise<boolean> {
  // Once normally, twice when the server asks to start again
  for (let attempt = 0; attempt < 2; attempt++) {
    const state = await local.getState();
    if (!state) return false;
    const collected = await local.collectChanges();
    const response = await send({
      protocol: PROTOCOL,
      epoch: state.epoch,
      cursor: state.cursor,
      ...collected.changes,
    });
    if (!response.reset) {
      await local.applyChanges(collected, response);
      return hasNews(collected.changes, response);
    }
    await local.startAgain(response.epoch);
  }
  throw new Error("The server keeps asking to start again");
}
