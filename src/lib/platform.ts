/** True on Android and iOS. iPads present themselves as Macs, but Macs have no touch screen. */
export const isMobile =
  /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export function isTouchEvent(event: { nativeEvent: Event }): boolean {
  const { nativeEvent } = event;
  return (
    nativeEvent instanceof PointerEvent && nativeEvent.pointerType === "touch"
  );
}
