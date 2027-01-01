import { useEffect, useState } from "react";
import { LuEye } from "react-icons/lu";

const ADDRESS = "/api/printer/viewers";

/** How many people have the page open and in view right now, this one included. */
export function ViewerCount() {
  const [viewers, setViewers] = useState<number | null>(null);

  useEffect(() => {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    let timer: number | undefined;
    let stopped = false;

    const arrive = async () => {
      window.clearTimeout(timer);
      if (document.hidden || stopped) return;
      let seconds = 30;
      try {
        const response = await fetch(ADDRESS, { method: "POST", body: id });
        if (response.ok) {
          const answer: { viewers: number; seconds: number } = await response.json();
          seconds = answer.seconds;
          if (!stopped) setViewers(answer.viewers);
        }
      } catch {
        // Keep the last count and try again later.
      }
      window.clearTimeout(timer);
      if (!stopped) timer = window.setTimeout(arrive, seconds * 1000);
    };
    const leave = () => {
      window.clearTimeout(timer);
      navigator.sendBeacon(ADDRESS, `${id} left`);
    };
    const onVisibility = () => (document.hidden ? leave() : void arrive());

    void arrive();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
      leave();
    };
  }, []);

  if (viewers === null) return null;
  return (
    <p className="flex items-center gap-1.5 text-sm text-graphite-500 tabular-nums dark:text-graphite-400">
      <LuEye aria-hidden className="size-4" />
      {viewers.toLocaleString("en-US")} watching
    </p>
  );
}
