import { useEffect, useRef } from "react";

/** A blueprint of a Benchy, slowly turning. Shown when nothing is printing. */
export function Benchy() {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    let dispose: (() => void) | undefined;

    void (async () => {
      try {
        // Loaded on demand so three.js stays out of every other page.
        const { createBenchyScene, loadBenchy } = await import("./benchy-scene");
        const mesh = await loadBenchy("/benchy.mesh", signal);
        if (signal.aborted || !container.current) return;
        const dark = window.matchMedia("(prefers-color-scheme: dark)");
        const scene = createBenchyScene(container.current, mesh, {
          dark: dark.matches,
          still: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        });
        dispose = scene.dispose;
        dark.addEventListener("change", (event) => scene.setDark(event.matches), { signal });
      } catch (error) {
        // Only a decoration, so the card is fine without it.
        if (!signal.aborted) console.error(error);
      }
    })();

    return () => {
      abort.abort();
      dispose?.();
    };
  }, []);

  return (
    <div
      ref={container}
      role="img"
      aria-label="Blueprint of a Benchy, the little boat everyone prints first"
      className="absolute inset-0"
    />
  );
}
