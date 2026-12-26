import { expect, test } from "vitest";
import { setDragging, whenNotDragging } from "./dragging";

test("waits for the end of a drag and drop, and only runs the last action", () => {
  const done: string[] = [];
  whenNotDragging(() => done.push("now"));
  setDragging(true);
  whenNotDragging(() => done.push("first"));
  whenNotDragging(() => done.push("last"));
  expect(done).toEqual(["now"]);
  setDragging(false);
  setDragging(false);
  expect(done).toEqual(["now", "last"]);
});
