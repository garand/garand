import { useEffect, useRef, useState } from "react";
import type { createToolpathScene } from "./toolpath-scene";

type Scene = ReturnType<typeof createToolpathScene>;

export function ModelViewer({
  modelId,
  layer,
  active,
}: {
  modelId: string;
  layer: number;
  active: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<Scene | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    let created: Scene | null = null;
    let retry: number | undefined;
    setFailed(false);

    void (async () => {
      try {
        // Loaded on demand so three.js stays out of every other page.
        const { createToolpathScene, loadToolpaths } = await import("./toolpath-scene");
        const toolpaths = await loadToolpaths(modelId, abort.signal);
        if (abort.signal.aborted || !container.current) return;
        created = createToolpathScene(container.current, toolpaths, {
          dark: window.matchMedia("(prefers-color-scheme: dark)").matches,
          still: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        });
        setScene(created);
      } catch (error) {
        if (abort.signal.aborted) return;
        console.error(error);
        setFailed(true);
        // The model can arrive a moment after the status that mentions it.
        if (attempt < 5) retry = window.setTimeout(() => setAttempt(attempt + 1), 5000);
      }
    })();

    return () => {
      abort.abort();
      window.clearTimeout(retry);
      created?.dispose();
      setScene(null);
    };
  }, [modelId, attempt]);

  useEffect(() => {
    scene?.setLayer(layer, active);
  }, [scene, layer, active]);

  return (
    <div
      ref={container}
      role="img"
      aria-label={`3D view of the print up to layer ${layer}. Drag to turn it.`}
      className="absolute inset-0"
    >
      {scene ? null : (
        <p className="absolute inset-0 grid place-items-center text-sm text-graphite-500 dark:text-graphite-400">
          {failed && attempt >= 5 ? "The model couldn’t be loaded" : "Loading the model…"}
        </p>
      )}
    </div>
  );
}
