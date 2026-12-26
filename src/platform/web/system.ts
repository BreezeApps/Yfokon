import { version } from "../../../package.json";

const PREFIX = "config.";

export async function getConfig(key: string): Promise<unknown> {
  const value = localStorage.getItem(PREFIX + key);
  return value === null ? undefined : JSON.parse(value);
}

export async function setConfig(key: string, value: unknown): Promise<void> {
  localStorage.setItem(PREFIX + key, JSON.stringify(value));
}

export async function confirm(text: string): Promise<boolean> {
  return window.confirm(text);
}

export async function message(text: string, _options?: object): Promise<void> {
  window.alert(text);
}

export async function openUrl(url: string): Promise<void> {
  if (url.startsWith("mailto:")) window.location.href = url;
  else window.open(url, "_blank", "noopener");
}

export async function getVersion(): Promise<string> {
  return version;
}

export async function savePdf(fileName: string, produce: () => Promise<Blob>): Promise<void> {
  const url = URL.createObjectURL(await produce());
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  // Some browsers start the download after the click returns
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The back button belongs to the browser. */
export function listenBackButton(_onBack: () => void): () => void {
  return () => {};
}
