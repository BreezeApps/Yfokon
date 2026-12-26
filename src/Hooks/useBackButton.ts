import { useEffect, useRef } from "react";
import { listenBackButton } from "@platform/system";

type Handler = { current: () => void };

// What is open, the last one on top. Android keeps its default behavior when nothing is.
const handlers: Handler[] = [];
let stopListening: (() => void) | null = null;

function updateListener() {
  if (handlers.length > 0 && stopListening === null) {
    stopListening = listenBackButton(() => handlers[handlers.length - 1]?.current());
  } else if (handlers.length === 0 && stopListening !== null) {
    stopListening();
    stopListening = null;
  }
}

/** While `active`, Android's back button calls `onBack` instead of leaving the app. */
export function useBackButton(active: boolean, onBack: () => void) {
  const handler = useRef(onBack);

  useEffect(() => {
    handler.current = onBack;
  });

  useEffect(() => {
    if (!active) return;
    handlers.push(handler);
    updateListener();
    return () => {
      handlers.splice(handlers.indexOf(handler), 1);
      updateListener();
    };
  }, [active]);
}
