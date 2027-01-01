import { Link } from "@tanstack/react-router";
import { LuArrowUpRight } from "react-icons/lu";
import { formatMinutes } from "./format";
import { ModelViewer } from "./model-viewer";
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
      className="group relative flex h-80 flex-col overflow-hidden rounded-2xl bg-graphite-500/5 transition-[scale,background-color] duration-700 ease-out hover:bg-graphite-500/10 motion-safe:sm:hover:scale-[1.015] lg:h-104"
    >
      <div className="flex items-center justify-between px-8 pt-5 sm:px-10 lg:px-6">
        <h2 className="font-medium text-graphite-900 dark:text-graphite-100">3D Printer</h2>
        {live ? <LiveBadge paused={live.state === "paused"} /> : null}
      </div>

      <div className="relative min-h-0 flex-1">
        {status?.modelId ? (
          <ModelViewer modelId={status.modelId} layer={Number.MAX_SAFE_INTEGER} preview />
        ) : snapshot ? (
          <Vase />
        ) : null}
      </div>

      <div className="px-8 pb-5 sm:px-10 lg:px-6">
        <p className="flex items-center justify-between gap-4 text-graphite-900 dark:text-graphite-100">
          <span className="truncate">
            {status?.name ?? (live ? "Untitled print" : "See what I’m making")}
          </span>
          <LuArrowUpRight
            aria-hidden
            className="size-4 flex-none text-graphite-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
          />
        </p>
        <p className="text-sm text-graphite-500 tabular-nums dark:text-graphite-400">
          {live
            ? [
                `${percent}% printed`,
                live.minutesLeft === null ? null : `${formatMinutes(live.minutesLeft)} left`,
              ]
                .filter(Boolean)
                .join(" · ")
            : snapshot?.online && status?.state === "preparing"
              ? "Warming up"
              : status?.name
                ? "The last print"
                : "Live camera and 3D model"}
        </p>
      </div>

      {live ? (
        <div className="absolute inset-x-0 bottom-0 h-1 bg-graphite-500/10">
          <div
            className="h-full bg-brand-pa-media transition-[width] duration-700 ease-out"
            style={{ width: `${percent}%` }}
          />
        </div>
      ) : null}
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
      className="absolute inset-0 m-auto h-3/5 text-brand-pa-media"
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
