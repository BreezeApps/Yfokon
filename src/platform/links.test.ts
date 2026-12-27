import { expect, test } from "vitest";
import { readGrant } from "./tauri/loginReturn";
import { readShareToken } from "./web/shareLink";

test("the app only takes the grant of its own login", () => {
  expect(readGrant("yfokon://login?id=a&grant=c0", "a")).toBe("c0");
  expect(readGrant("yfokon://login?id=b&grant=c0", "a")).toBeNull();
  expect(readGrant("yfokon://autre?id=a&grant=c0", "a")).toBeNull();
  expect(readGrant("https://login?id=a&grant=c0", "a")).toBeNull();
});

test("only a complete share link is opened", () => {
  const token = "0f".repeat(32);
  expect(readShareToken(`#share=${token}`)).toBe(token);
  for (const bad of ["", "#share=", "#share=abc", `#share=${token}<b>`, `#${token}`]) {
    expect(readShareToken(bad), bad).toBeNull();
  }
});
