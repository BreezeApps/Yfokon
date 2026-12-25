import { useEffect, useRef } from "react";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { type PluginListener } from "@tauri-apps/api/core";
import { isMobile } from "@/lib/platform";

type Handler = { current: () => void };

// What is open, the last one on top. Android keeps its default behavior when nothing is.
const handlers: Handler[] = [];
let listener: Promise<PluginListener> | null = null;

function updateListener() {
  if (handlers.length > 0 && listener === null) {
    listener = onBackButtonPress(() => handlers[handlers.length - 1]?.current());
    listener.catch((e) => console.error("Failed to listen to back button:", e));
  } else if (handlers.length === 0 && listener !== null) {
    listener.then((l) => l.unregister()).catch(() => {});
    listener = null;
  }
}

/** While `active`, Android's back button calls `onBack` instead of leaving the app. */
export function useBackButton(active: boolean, onBack: () => void) {
  const handler = useRef(onBack);

  useEffect(() => {
    handler.current = onBack;
  });

  useEffect(() => {
    if (!isMobile || !active) return;
    handlers.push(handler);
    updateListener();
    return () => {
      handlers.splice(handlers.indexOf(handler), 1);
      updateListener();
    };
  }, [active]);
}
