import { load } from "@tauri-apps/plugin-store";

export async function getConfig(key: string): Promise<unknown> {
  const config = await load("config.json");
  return await config.get(key);
}

export async function setConfig(key: string, value: unknown): Promise<void> {
  const config = await load("config.json");
  await config.set(key, value);
}
