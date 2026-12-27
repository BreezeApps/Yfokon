import { useEffect, useRef } from "react";
import { listenBackButton } from "@platform/system";

type Handler = { current: () => void };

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
