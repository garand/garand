import { Link } from "@tanstack/react-router";
import { formatMinutes } from "./format";
import { ModelViewer } from "./model-viewer";
import { ProgressBar } from "./progress-bar";
import { useSnapshot } from "./use-snapshot";

/**
 * Points to the printer page from the home page. Shows how the current print
 * will look when it's done, or the last one when the printer is off.
 */
export function PrinterCallout() {
  const snapshot = useSnapshot(10_000);
  const status = snapshot?.status ?? null;
  const live =
    snapshot?.online && (status?.state === "printing" || status?.state === "paused")
      ? status
      : null;
  const percent = live ? Math.round(live.percent ?? 0) : null;

  return (
    <Link
      to="/3d-printer"
      className="group flex h-40 items-center gap-5 rounded-2xl bg-graphite-500/5 pr-8 pl-5 transition-[scale,background-color] duration-700 ease-out hover:bg-graphite-500/10 motion-safe:sm:hover:scale-[1.015] sm:pr-10 sm:pl-7 lg:pr-6 lg:pl-4"
    >
      <div className="relative h-32 w-28 flex-none sm:w-36">
        {status?.modelId ? (
          <ModelViewer modelId={status.modelId} layer={Number.MAX_SAFE_INTEGER} preview />
        ) : snapshot ? (
          <Vase />
        ) : null}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex h-5 items-center justify-between gap-3">
          <h2 className="text-sm text-graphite-500 dark:text-graphite-400">3D Printer</h2>
          {live ? <LiveBadge paused={live.state === "paused"} /> : null}
        </div>
        <p className="mt-2 truncate font-medium text-graphite-900 dark:text-graphite-100">
          {status?.name ?? (live ? "Untitled print" : "See what I’m making")}
        </p>
        {live ? (
          <div className="mt-3">
            <ProgressBar percent={percent ?? 0} working={live.state === "printing"} />
          </div>
        ) : null}
        <p
          className={`flex justify-between gap-3 text-sm text-graphite-500 tabular-nums dark:text-graphite-400 ${live ? "mt-2" : "mt-0.5"}`}
        >
          {live ? (
            <>
              <span>{percent}%</span>
              {live.minutesLeft === null ? null : (
                <span>{formatMinutes(live.minutesLeft)} left</span>
              )}
            </>
          ) : snapshot?.online && status?.state === "preparing" ? (
            "Warming up"
          ) : status?.name ? (
            "The last print"
          ) : (
            "Live camera and 3D model"
          )}
        </p>
      </div>
    </Link>
  );
}

function LiveBadge({ paused }: { paused: boolean }) {
  if (paused) {
    return (
      <span className="rounded-full bg-amber-400/20 px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
        Paused
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 py-0.5 pr-2.5 pl-2 text-xs font-semibold text-white">
      <span aria-hidden className="relative flex size-1.5">
        <span className="absolute inset-0 rounded-full bg-white motion-safe:animate-ping" />
        <span className="relative size-1.5 rounded-full bg-white" />
      </span>
      Live
    </span>
  );
}

const LAYERS = 15;
/** Half the width of each layer, bottom to top. */
const WIDTHS = Array.from({ length: LAYERS }, (_, index) => {
  const height = index / (LAYERS - 1);
  return Math.round((15 + 9 * Math.sin(height * 4.4 + 0.3)) * 10) / 10;
});

/** Stands in when there's no model to show. */
function Vase() {
  return (
    <svg
      viewBox="0 0 56 72"
      aria-hidden
      className="absolute inset-0 m-auto h-4/5 text-brand-pa-media"
    >
      {WIDTHS.map((width, index) => (
        <ellipse
          key={index}
          cx="28"
          cy={62 - index * 3.7}
          rx={width}
          ry={width * 0.3}
          strokeWidth="2"
          fill="none"
          stroke="currentColor"
        />
      ))}
    </svg>
  );
}
