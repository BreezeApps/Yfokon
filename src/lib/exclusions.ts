import { type DataStore } from "./db/dataStore";

export type ExclusionTarget = "widget" | "notifications" | "byDate";

const OPTION_KEYS: Record<ExclusionTarget, string> = {
  widget: "excluded.widget",
  notifications: "excluded.notifications",
  byDate: "excluded.byDate",
};

export function parseExclusions(value: string | null): string[] {
  try {
    const list: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(list) ? list.filter((uid): uid is string => typeof uid === "string") : [];
  } catch {
    return [];
  }
}

export async function getExclusions(data: DataStore, target: ExclusionTarget): Promise<string[]> {
  return parseExclusions(await data.getOptionByKey(OPTION_KEYS[target]));
}

export async function setExclusions(
  data: DataStore,
  target: ExclusionTarget,
  uids: Iterable<string>,
): Promise<void> {
  await data.updateOption(OPTION_KEYS[target], JSON.stringify([...new Set(uids)].sort()));
}

export function isExcluded(
  excluded: ReadonlySet<string>,
  ...uids: (string | null | undefined)[]
): boolean {
  return uids.some((uid) => uid != null && excluded.has(uid));
}
