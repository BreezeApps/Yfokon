import { downloadDir, join } from "@tauri-apps/api/path";

export async function getDownloadPath(fileName: string): Promise<string> {
  try {
    return await join(await downloadDir(), fileName);
  } catch {
    return fileName;
  }
}
