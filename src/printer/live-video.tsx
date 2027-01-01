import { useEffect, useRef, useState } from "react";

/** Plays our own camera video, and stops downloading while the tab is hidden. */
export function LiveVideo({ source }: { source: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const element = video.current!;
    let stop: (() => void) | null = null;
    let retry: number | undefined;
    let cancelled = false;

    const start = async () => {
      const { default: Hls } = await import("hls.js");
      if (cancelled || stop || document.hidden) return;
      if (Hls.isSupported()) {
        const hls = new Hls({ liveSyncDurationCount: 2, liveMaxLatencyDurationCount: 6 });
        hls.on(Hls.Events.ERROR, (_event, error) => {
          if (error.fatal) restart();
        });
        hls.loadSource(source);
        hls.attachMedia(element);
        stop = () => hls.destroy();
      } else {
        // Safari on iPhone plays HLS by itself.
        element.src = source;
        element.onerror = restart;
        stop = () => {
          element.onerror = null;
          element.removeAttribute("src");
          element.load();
        };
      }
      // Browsers can refuse to autoplay; the controls are there for that.
      element.play().catch(() => {});
    };
    const end = () => {
      window.clearTimeout(retry);
      stop?.();
      stop = null;
      setPlaying(false);
    };
    const restart = () => {
      end();
      retry = window.setTimeout(start, 4000);
    };
    const onVisibility = () => {
      end();
      if (!document.hidden) void start();
    };

    void start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      end();
    };
  }, [source]);

  return (
    <div className="relative size-full">
      <video
        ref={video}
        muted
        playsInline
        controls
        aria-label="Live camera inside the printer"
        onPlaying={() => setPlaying(true)}
        className="size-full object-contain"
      />
      {playing ? null : (
        <p className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-graphite-400">
          Connecting to the camera…
        </p>
      )}
    </div>
  );
}
