import { createFileRoute, Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";
import { LuArrowLeft } from "react-icons/lu";
import { LiveVideo } from "../printer/live-video";
import { ModelViewer } from "../printer/model-viewer";
import type {
  Camera,
  Filament,
  PrinterSnapshot,
  PrinterState,
  PrinterStatus,
} from "../printer/types";

export const Route = createFileRoute("/3d-printer")({
  head: () => ({
    meta: [
      { title: "3D Printer · Anthony Garand" },
      {
        name: "description",
        content: "Watch what Anthony Garand’s 3D printer is making, live and layer by layer.",
      },
    ],
  }),
  component: PrinterPage,
});

const STATE_LABELS: Record<PrinterState, string> = {
  printing: "Printing",
  paused: "Paused",
  preparing: "Warming up",
  finished: "Finished",
  failed: "Stopped early",
  idle: "Idle",
};

function useSnapshot() {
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
      if (!stopped) timer = window.setTimeout(poll, 5000);
    };
    void poll();
    document.addEventListener("visibilitychange", poll);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, []);

  return snapshot;
}

function PrinterPage() {
  const snapshot = useSnapshot();
  const status = snapshot?.status ?? null;
  const online = snapshot?.online ?? false;

  return (
    <div className="min-h-screen bg-white px-6 py-8 text-graphite-900 sm:px-10 sm:py-10 md:py-12 lg:py-24 dark:bg-graphite-900 dark:text-graphite-50">
      <div className="mx-auto w-full max-w-6xl">
        <Link
          to="/"
          className="group inline-flex items-center gap-2 text-sm text-graphite-500 hover:text-graphite-900 dark:text-graphite-400 dark:hover:text-graphite-100"
        >
          <LuArrowLeft className="size-4 transition-transform group-hover:-translate-x-0.5" />
          Anthony Garand
        </Link>

        <header className="mt-10 max-w-xl">
          <h1 className="text-3xl leading-tight font-medium tracking-tight">3D Printer</h1>
          <p className="mt-3 text-graphite-600 dark:text-graphite-300">
            A Bambu Lab X2D in my house, and whatever it’s making right now.
          </p>
        </header>

        {snapshot === null ? (
          <Empty>Checking on the printer…</Empty>
        ) : status === null || (!online && !status.modelId) ? (
          <Empty>The printer is off. Check back later.</Empty>
        ) : (
          <Print status={status} online={online} />
        )}
      </div>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="mt-10 grid min-h-80 place-items-center rounded-2xl bg-graphite-500/5 px-6 text-center text-graphite-500 dark:text-graphite-400">
      {children}
    </p>
  );
}

function Print({ status, online }: { status: PrinterStatus; online: boolean }) {
  const { state, modelId, layer, totalLayers } = status;
  const busy = online && (state === "printing" || state === "paused" || state === "preparing");
  const camera = online ? status.camera : null;
  // Null follows the printer; a number is a layer picked with the slider.
  const [picked, setPicked] = useState<number | null>(null);
  useEffect(() => setPicked(null), [modelId]);

  const total = totalLayers ?? 0;
  const liveLayer = state === "finished" ? total : Math.min(layer ?? 0, total);
  const shownLayer = Math.min(picked ?? liveLayer, total);

  return (
    <>
      <div className="mt-10 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 className="min-w-0 text-lg leading-tight font-medium break-words">
          {status.name ?? "Untitled print"}
        </h2>
        <p className="flex items-center gap-2 text-sm text-graphite-600 dark:text-graphite-300">
          <span
            aria-hidden
            className={`size-2 rounded-full ${
              busy && state !== "paused"
                ? "bg-emerald-500"
                : busy
                  ? "bg-amber-400"
                  : "bg-graphite-400"
            }`}
          />
          {online ? STATE_LABELS[state] : "Offline, showing the last print"}
        </p>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <section
          aria-label="Model"
          className="flex flex-col overflow-hidden rounded-2xl bg-graphite-500/5"
        >
          <div className="relative min-h-80 flex-1 sm:min-h-[28rem]">
            {modelId ? (
              <ModelViewer modelId={modelId} layer={shownLayer} active={busy && shownLayer > 0} />
            ) : (
              <p className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-graphite-500 dark:text-graphite-400">
                No 3D model for this print
              </p>
            )}
          </div>
          {modelId && total > 0 ? (
            <div className="flex items-center gap-4 px-5 pb-5 text-sm">
              <label htmlFor="layer" className="flex-none tabular-nums">
                Layer {shownLayer}
                <span className="text-graphite-500 dark:text-graphite-400"> of {total}</span>
              </label>
              <input
                id="layer"
                type="range"
                min={0}
                max={total}
                value={shownLayer}
                onChange={(event) => setPicked(Number(event.target.value))}
                className="h-6 min-w-0 flex-1 cursor-pointer accent-graphite-900 dark:accent-graphite-100"
              />
              {picked === null ? null : (
                <button
                  type="button"
                  onClick={() => setPicked(null)}
                  className="flex-none rounded-full border border-graphite-200 px-3 py-1 text-graphite-700 transition-colors hover:border-graphite-300 hover:text-graphite-900 dark:border-graphite-700 dark:text-graphite-300 dark:hover:border-graphite-600 dark:hover:text-graphite-100"
                >
                  {busy ? "Back to live" : "Reset"}
                </button>
              )}
            </div>
          ) : null}
        </section>

        <div className="flex flex-col gap-5">
          <section
            aria-label="Camera"
            className="aspect-video overflow-hidden rounded-2xl bg-graphite-950"
          >
            {camera?.service === "hls" ? (
              <LiveVideo source={camera.url} />
            ) : camera ? (
              <iframe
                title="Live camera inside the printer"
                src={playerUrl(camera)}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                referrerPolicy="strict-origin-when-cross-origin"
                className="size-full"
              />
            ) : (
              <p className="grid size-full place-items-center text-sm text-graphite-400">
                The camera is off
              </p>
            )}
          </section>

          <section
            aria-label="Progress"
            className="flex flex-1 flex-col justify-between gap-6 rounded-2xl bg-graphite-500/5 p-6"
          >
            <div>
              <div className="flex items-baseline justify-between gap-4">
                <p className="text-4xl leading-none font-semibold tracking-tighter tabular-nums">
                  {state === "finished" ? 100 : Math.round(status.percent ?? 0)}%
                </p>
                {busy && status.minutesLeft !== null ? (
                  <p className="text-sm text-graphite-600 tabular-nums dark:text-graphite-300">
                    {formatMinutes(status.minutesLeft)} left
                  </p>
                ) : null}
              </div>
              <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-graphite-500/15">
                <div
                  className="h-full rounded-full bg-brand-pa-media transition-[width] duration-700 ease-out"
                  style={{ width: `${state === "finished" ? 100 : (status.percent ?? 0)}%` }}
                />
              </div>
            </div>
            {online ? (
              <dl className="grid grid-cols-3 gap-4 text-sm sm:grid-cols-5">
                <Temperature label="Nozzle" value={status.nozzle} target={status.nozzleTarget} />
                <Temperature label="Bed" value={status.bed} target={status.bedTarget} />
                <Temperature label="Chamber" value={status.chamber} />
                <Reading label="Speed" value={percent(status.speed)} />
                <Reading label="Fan" value={percent(status.fan)} />
              </dl>
            ) : null}
          </section>
        </div>
      </div>

      {online && status.filaments.length > 0 ? <Filaments status={status} /> : null}
    </>
  );
}

function Filaments({ status }: { status: PrinterStatus }) {
  return (
    <section aria-labelledby="filament" className="mt-10">
      <h2 id="filament" className="text-lg leading-tight font-medium">
        Filament
      </h2>
      <div className="mt-4 flex flex-wrap gap-x-12 gap-y-8">
        {status.units.map((unit) => {
          const spools = status.filaments.filter((spool) => spool.unit === unit.name);
          if (spools.length === 0) return null;
          return (
            <div key={unit.name}>
              <h3 className="text-sm text-graphite-500 dark:text-graphite-400">
                {unit.name}
                {unit.dryingMinutesLeft !== null
                  ? ` · Drying, ${formatMinutes(unit.dryingMinutesLeft)} left`
                  : unit.humidity !== null
                    ? ` · ${unit.humidity}% humidity`
                    : null}
              </h3>
              <ul className="mt-3 flex flex-wrap gap-x-8 gap-y-4">
                {spools.map((spool, index) => (
                  <Spool key={index} spool={spool} />
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** A spool seen from the side: the ring of filament gets thinner as it runs out. */
function Spool({ spool }: { spool: Filament }) {
  const hub = 7;
  const width = 2 + 9 * ((spool.remaining ?? 100) / 100);
  return (
    <li className="flex items-center gap-3 text-sm">
      <svg viewBox="0 0 40 40" aria-hidden className="size-10 flex-none">
        <circle cx="20" cy="20" r="19.5" className="fill-graphite-500/10 stroke-graphite-500/30" />
        <circle
          cx="20"
          cy="20"
          r={hub + width / 2}
          fill="none"
          stroke={spool.color}
          strokeWidth={width}
        />
        <circle cx="20" cy="20" r={hub} className="fill-white dark:fill-graphite-900" />
      </svg>
      <div>
        <p className={spool.active ? "font-medium" : undefined}>{spool.material}</p>
        <p className="text-graphite-500 tabular-nums dark:text-graphite-400">
          {[
            spool.active ? "In use" : null,
            spool.remaining === null ? null : `${spool.remaining}% left`,
          ]
            .filter(Boolean)
            .join(" · ") || "Loaded"}
        </p>
      </div>
    </li>
  );
}

function Reading({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-graphite-500 dark:text-graphite-400">{label}</dt>
      <dd className="mt-0.5 tabular-nums">{value ?? "–"}</dd>
    </div>
  );
}

function Temperature({
  label,
  value,
  target,
}: {
  label: string;
  value: number | null;
  target?: number | null;
}) {
  const reading = value === null ? null : Math.round(value);
  // Only worth showing while it's still heating up.
  const heating = reading !== null && target && target - reading > 3;
  return (
    <Reading
      label={label}
      value={
        reading === null ? null : (
          <>
            {reading}°C
            {heating ? (
              <span className="text-graphite-500 dark:text-graphite-400"> of {target}</span>
            ) : null}
          </>
        )
      }
    />
  );
}

const percent = (value: number | null) => (value === null ? null : `${value}%`);

function playerUrl({ service, channel }: Exclude<Camera, { service: "hls" }>) {
  if (service === "youtube") {
    return `https://www.youtube.com/embed/live_stream?channel=${channel}&autoplay=1&mute=1&playsinline=1`;
  }
  // Twitch only plays on sites named in the address.
  return `https://player.twitch.tv/?channel=${channel}&parent=${window.location.hostname}&muted=true&autoplay=true`;
}

function formatMinutes(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}
