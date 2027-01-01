import { LuDroplet, LuHeater } from "react-icons/lu";
import { FilamentBox, boxLayout } from "./filament-box";
import { formatMinutes } from "./format";
import type { Filament, FilamentUnit, PrinterStatus } from "./types";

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
          <Unit
            key={unit.name}
            unit={unit}
            spools={spools}
            printing={status.state === "printing"}
          />
        ))}
      </div>
    </section>
  );
}

function Unit({
  unit,
  spools,
  printing,
}: {
  unit: FilamentUnit;
  spools: Filament[];
  printing: boolean;
}) {
  // The AMS HT holds one spool, and the others four.
  const slots = unit.name.startsWith("AMS HT") ? spools.length : Math.max(4, spools.length);
  const layout = boxLayout(slots);
  return (
    <div
      className={slots === 1 ? "w-2/5 min-w-40" : "w-full min-w-0"}
      style={{ maxWidth: layout.width }}
    >
      <FilamentBox layout={layout} spools={spools} printing={printing} />
      <ul
        className="mt-3 grid text-center text-sm"
        style={{
          gridTemplateColumns: `repeat(${slots}, minmax(0, 1fr))`,
          padding: layout.labelPadding,
        }}
      >
        {spools.map((spool, index) => (
          <li
            key={index}
            className="row-span-2 grid min-w-0 grid-rows-subgrid px-0.5 wrap-anywhere max-sm:text-xs"
          >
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

      <p className="mt-4 flex flex-wrap items-center justify-center gap-x-3 text-sm text-graphite-500 tabular-nums dark:text-graphite-400">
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
