import { useEffect, useState } from "react";
import type { PrinterSnapshot } from "./types";

/** What the printer is doing, checked every few seconds while the tab is visible. Null until the first answer. */
export function useSnapshot(interval = 5000) {
  const [snapshot, setSnapshot] = useState<PrinterSnapshot | null>(null);

  useEffect(() => {
    let timer: number | undefined;
    let stopped = false;
    const poll = async () => {
      window.clearTimeout(timer);
      if (!document.hidden) {
        try {
          const response = await fetch("/api/printer");
          if (response.ok && !stopped) setSnapshot(await response.json());
          else if (!stopped) setSnapshot((current) => current ?? { online: false, status: null });
        } catch {
          // Keep showing the last known state, or offline if there isn't one.
          if (!stopped) setSnapshot((current) => current ?? { online: false, status: null });
        }
      }
      if (!stopped) timer = window.setTimeout(poll, interval);
    };
    void poll();
    document.addEventListener("visibilitychange", poll);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [interval]);

  return snapshot;
}
