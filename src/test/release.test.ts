import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const listing = "fastlane/metadata/android";
const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const versionCode: number = config.bundle.android.versionCode;

// F-Droid reads both numbers from tauri.conf.json: a forgotten one hides the update
test("the Android version code follows the version", () => {
  const [major, minor, patch] = config.version.split(".").map(Number);
  expect(versionCode).toBe(major * 1_000_000 + minor * 1_000 + patch);
  expect(JSON.parse(readFileSync("package.json", "utf8")).version).toBe(config.version);
});

test.each(["en-US", "fr-FR"])("the %s store listing is complete", (locale) => {
  expect(existsSync(`${listing}/${locale}/changelogs/${versionCode}.txt`)).toBe(true);
  // Longer texts are cut by F-Droid
  expect(readFileSync(`${listing}/${locale}/short_description.txt`, "utf8").trim().length).toBeLessThanOrEqual(80);
});
