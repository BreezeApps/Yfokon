import { downloadDir, join } from "@tauri-apps/api/path";

/** Suggested path in the downloads folder, or just the file name if the system has no such folder. */
export async function getDownloadPath(fileName: string): Promise<string> {
  try {
    return await join(await downloadDir(), fileName);
  } catch {
    return fileName;
  }
}
