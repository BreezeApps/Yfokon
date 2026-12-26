import { load } from "@tauri-apps/plugin-store";

/** Reads a preference of this device, from `config.json`. */
export async function getConfig(key: string): Promise<unknown> {
  const config = await load("config.json");
  return await config.get(key);
}

/** Changes a preference of this device. The file is saved automatically. */
export async function setConfig(key: string, value: unknown): Promise<void> {
  const config = await load("config.json");
  await config.set(key, value);
}
