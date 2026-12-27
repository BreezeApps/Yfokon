export const isMobile =
  /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export function isTouchEvent(event: { nativeEvent: Event }): boolean {
  const { nativeEvent } = event;
  return (
    nativeEvent instanceof PointerEvent && nativeEvent.pointerType === "touch"
  );
}
