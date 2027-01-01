/** How far along the print is. A shine runs along it while the printer is working. */
export function ProgressBar({ percent, working }: { percent: number; working: boolean }) {
  return (
    <div className="h-2 overflow-hidden rounded-full bg-graphite-500/15">
      <div
        className="relative h-full min-w-2 overflow-hidden rounded-full bg-blue-500 transition-[width] duration-700 ease-out"
        style={{ width: `${percent}%` }}
      >
        {working ? (
          <div className="absolute inset-0 -translate-x-full bg-linear-to-r from-transparent via-white/60 to-transparent motion-safe:animate-shine" />
        ) : null}
      </div>
    </div>
  );
}
