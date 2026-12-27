import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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

// F-Droid only keeps our signature when it builds the same APK as GitHub
test("GitHub and F-Droid build with the same tools", () => {
  const github = readFileSync(".github/actions/android-setup/action.yml", "utf8");
  // F-Droid wraps the long lines
  const fdroid = readFileSync("fdroid/fr.breezeapps.yfokon.yml", "utf8").replace(/\n {8}(?=\S)/g, " ");
  const tools = (text: string, pnpm: RegExp, ndk: RegExp) =>
    [pnpm, ndk, /rustup default ([\d.]+)/, /rustup target add (.+)/].map((tool) => tool.exec(text)?.[1]);
  const expected = tools(fdroid, /pnpm@([\d.]+)/, /ndk: ([\d.]+)/);
  expect(expected).not.toContain(undefined);
  expect(tools(github, /version: ([\d.]+)/, /ndk;([\d.]+)/)).toEqual(expected);
});

test("the build date is the date of the commit", () => {
  const folder = mkdtempSync(join(tmpdir(), "yfokon-"));
  const date = "2026-01-02T03:04:05.000Z";
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
      cwd: folder,
      env: { ...process.env, GIT_COMMITTER_DATE: date },
    });
  try {
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "t");
    execFileSync("node", [resolve("scripts/setBuildDate.js")], { cwd: folder });
    expect(readFileSync(join(folder, ".env"), "utf8")).toBe(`VITE_BUILD_DATE=${date}\n`);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
