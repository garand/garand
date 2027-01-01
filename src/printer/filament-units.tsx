import { LuDroplet, LuHeater } from "react-icons/lu";
import { formatMinutes } from "./format";
import type { Filament, FilamentUnit, PrinterStatus } from "./types";

/** The filament, drawn like the boxes it's in: spools seen from the front, behind a smoked lid. */
export function FilamentUnits({ status }: { status: PrinterStatus }) {
  const units = status.units
    .map((unit) => ({
      unit,
      spools: status.filaments.filter((spool) => spool.unit === unit.name),
    }))
    .filter(({ spools }) => spools.length > 0);
  if (units.length === 0) return null;

  return (
    <section aria-labelledby="filament" className="mt-10">
      <h2 id="filament" className="text-lg leading-tight font-medium">
        Filament
      </h2>
      <div className="mt-5 flex flex-wrap items-start gap-x-8 gap-y-10">
        {units.map(({ unit, spools }) => (
          <Unit key={unit.name} unit={unit} spools={spools} />
        ))}
      </div>
    </section>
  );
}

function Unit({ unit, spools }: { unit: FilamentUnit; spools: Filament[] }) {
  // The AMS HT holds one spool, and the others four.
  const slots = unit.name.startsWith("AMS HT") ? spools.length : Math.max(4, spools.length);
  const columns = { gridTemplateColumns: `repeat(${slots}, minmax(0, 1fr))` };
  return (
    <div className="w-full" style={{ maxWidth: (slots === 1 ? 10 : slots * 7.5) + "rem" }}>
      <div aria-hidden>
        <div
          className="relative grid justify-items-center gap-2 overflow-hidden rounded-t-[2rem] rounded-b-md bg-linear-to-b from-graphite-700 to-graphite-900 px-4 pt-5 sm:px-5 dark:from-graphite-800 dark:to-graphite-950"
          style={columns}
        >
          {Array.from({ length: slots }, (_, slot) => (
            <Spool key={slot} spool={spools[slot]} />
          ))}
          {/* Light on the lid */}
          <div className="pointer-events-none absolute inset-0 rounded-[inherit] bg-linear-to-b from-white/15 to-transparent to-35% ring-1 ring-white/10 ring-inset" />
        </div>
        <div
          className="mt-0.5 grid justify-items-center gap-2 rounded-t-md rounded-b-2xl bg-graphite-200 px-4 py-3 sm:px-5 dark:bg-graphite-700"
          style={columns}
        >
          {Array.from({ length: slots }, (_, slot) => (
            <span
              key={slot}
              className={`h-1 w-7 rounded-full ${
                spools[slot]?.active
                  ? "bg-emerald-500 shadow-[0_0_10px] shadow-emerald-500"
                  : "bg-graphite-900/10 dark:bg-white/10"
              }`}
            />
          ))}
        </div>
      </div>

      <ul className="mt-3 grid gap-2 px-4 text-center text-sm sm:px-5" style={columns}>
        {spools.map((spool, index) => (
          <li key={index} className="min-w-0 max-sm:text-xs">
            <p className={`leading-tight text-balance ${spool.active ? "font-medium" : ""}`}>
              {spool.material}
            </p>
            <p className="mt-1 text-graphite-500 tabular-nums dark:text-graphite-400">
              {spool.remaining === null ? "Loaded" : `${spool.remaining}%`}
              {spool.active ? <span className="sr-only">, in use</span> : null}
            </p>
          </li>
        ))}
      </ul>

      <p className="mt-4 flex flex-wrap items-center justify-center gap-x-3 text-sm whitespace-nowrap text-graphite-500 tabular-nums dark:text-graphite-400">
        <span>{unit.name}</span>
        {unit.dryingMinutesLeft !== null ? (
          <span className="flex items-center gap-1.5">
            <LuHeater aria-hidden className="size-3.5" />
            Drying, {formatMinutes(unit.dryingMinutesLeft)} left
          </span>
        ) : unit.humidity !== null ? (
          <span className="flex items-center gap-1.5">
            <LuDroplet aria-hidden className="size-3.5" />
            {unit.humidity}% humidity
          </span>
        ) : null}
      </p>
    </div>
  );
}

/** From the front, so the filament between the two sides gets shorter as it runs out. */
function Spool({ spool }: { spool: Filament | undefined }) {
  if (!spool) return <div className="h-32 w-full max-w-16 sm:h-36" />;
  const full = 46 + 48 * ((spool.remaining ?? 100) / 100);
  return (
    // The bottom sits down in the box.
    <div className="-mb-5 flex h-32 w-full max-w-16 items-center sm:h-36">
      <Flange />
      <div
        className="relative min-w-0 flex-1 overflow-hidden rounded-[3px]"
        style={{ height: `${full}%`, backgroundColor: spool.color }}
      >
        {/* The windings, then the roundness. */}
        <div className="absolute inset-0 bg-[repeating-linear-gradient(90deg,rgb(0_0_0/0.16)_0_1px,transparent_1px_3px,rgb(255_255_255/0.1)_3px_4px)]" />
        <div className="absolute inset-0 bg-[linear-gradient(rgb(0_0_0/0.5),transparent_22%,rgb(255_255_255/0.28)_38%,transparent_58%,rgb(0_0_0/0.55))]" />
      </div>
      <Flange />
    </div>
  );
}

const Flange = () => (
  <div className="h-full w-1.5 flex-none rounded-full bg-linear-to-b from-graphite-500 via-graphite-300 to-graphite-600" />
);
