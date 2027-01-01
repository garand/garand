import { Link } from "@tanstack/react-router";
import { formatMinutes } from "./format";
import { BENCHY, ModelViewer } from "./model-viewer";
import { ProgressBar } from "./progress-bar";
import { useSnapshot } from "./use-snapshot";

/**
 * Points to the printer page from the home page. Shows how the current print
 * will look when it's done, or a Benchy when nothing is printing.
 */
export function PrinterCallout() {
  const snapshot = useSnapshot(10_000);
  const status = snapshot?.status ?? null;
  const current =
    snapshot?.online && status && ["printing", "paused", "preparing"].includes(status.state)
      ? status
      : null;
  const live = current?.state === "preparing" ? null : current;
  const percent = live ? Math.round(live.percent ?? 0) : null;

  return (
    <Link
      to="/3d-printer"
      className="group flex h-40 items-center gap-5 rounded-2xl bg-graphite-500/5 pr-8 pl-5 transition-[scale,background-color] duration-700 ease-out hover:bg-graphite-500/10 motion-safe:sm:hover:scale-[1.015] sm:pr-10 sm:pl-7 lg:pr-6 lg:pl-4"
    >
      <div className="relative h-32 w-28 flex-none sm:w-36">
        {snapshot && (!current || current.modelId) ? (
          <ModelViewer
            modelId={current?.modelId ?? BENCHY}
            layer={Number.MAX_SAFE_INTEGER}
            preview
          />
        ) : null}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex h-5 items-center justify-between gap-3">
          <h2 className="text-sm text-graphite-500 dark:text-graphite-400">3D Printer</h2>
          {live ? <LiveBadge paused={live.state === "paused"} /> : null}
        </div>
        <p className="mt-2 truncate font-medium text-graphite-900 dark:text-graphite-100">
          {current ? (current.name ?? "Untitled print") : "Nothing printing"}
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
          ) : current ? (
            "Warming up"
          ) : (
            "Check back soon"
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
