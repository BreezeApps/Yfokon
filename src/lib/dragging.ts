let dragging = false;
let waiting: (() => void) | null = null;

export function setDragging(value: boolean) {
  dragging = value;
  if (dragging || !waiting) return;
  const action = waiting;
  waiting = null;
  action();
}

export function whenNotDragging(action: () => void) {
  if (dragging) waiting = action;
  else action();
}
