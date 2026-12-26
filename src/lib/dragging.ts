let dragging = false;
let waiting: (() => void) | null = null;

export function setDragging(value: boolean) {
  dragging = value;
  if (dragging || !waiting) return;
  const action = waiting;
  waiting = null;
  action();
}

/** Runs `action` now, or once the current drag and drop is over. Only the last one is kept. */
export function whenNotDragging(action: () => void) {
  if (dragging) waiting = action;
  else action();
}
