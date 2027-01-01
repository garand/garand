import { useId } from "react";
import type { Filament } from "./types";

// A shallow view from the right. Depth projects right and slightly upwards.
const depth = 54;
const faceProjection = "matrix(.24 -.06 0 1 0 0)";
const pitch = 116;
const inset = 24;

export function boxLayout(slots: number) {
  const front = slots * pitch + 2 * inset;
  const width = front + depth;
  const centers = Array.from({ length: slots }, (_, i) => inset + (i + 0.5) * pitch);
  return {
    front,
    width,
    centers,
    labelPadding: `0 ${(100 * (inset + depth)) / width}% 0 ${(100 * inset) / width}%`,
  };
}

export function FilamentBox({
  layout,
  spools,
  printing,
}: {
  layout: ReturnType<typeof boxLayout>;
  spools: Filament[];
  printing: boolean;
}) {
  const id = useId();
  const { front, width, centers } = layout;
  const dome = `M8 158 V123 C8 56 20 5 35 5 H${front + 19} C${width - 20} 5 ${width - 8} 48 ${width - 8} 108 V145 L${front - 8} 158 Z`;

  return (
    <svg aria-hidden viewBox={`0 0 ${width} 258`} className="block w-full">
      <defs>
        <linearGradient id={id + "inside"} x2="0" y2="1">
          <stop stopColor="#555a61" />
          <stop offset=".65" stopColor="#24272d" />
          <stop offset="1" stopColor="#202228" />
        </linearGradient>
        <linearGradient id={id + "glass"} x2="0" y2="1">
          <stop stopColor="#171a21" stopOpacity=".48" />
          <stop offset=".08" stopColor="#b8c6d9" stopOpacity=".18" />
          <stop offset=".38" stopColor="#fff" stopOpacity=".08" />
          <stop offset=".39" stopColor="#0e121a" stopOpacity="0" />
          <stop offset=".84" stopColor="#151720" stopOpacity=".16" />
          <stop offset="1" stopColor="#161820" stopOpacity=".65" />
        </linearGradient>
        <linearGradient id={id + "rim"} x2="0" y2="1">
          <stop stopColor="#93969c" />
          <stop offset=".25" stopColor="#fff" />
          <stop offset=".56" stopColor="#e3e6e8" />
          <stop offset="1" stopColor="#575a61" />
        </linearGradient>
        <linearGradient id={id + "sheen"} x2="0" y2="1">
          <stop stopOpacity=".45" />
          <stop offset=".12" stopColor="white" stopOpacity=".02" />
          <stop offset=".26" stopColor="white" stopOpacity=".26" />
          <stop offset=".45" stopColor="white" stopOpacity=".02" />
          <stop offset=".7" stopOpacity=".36" />
          <stop offset="1" stopOpacity=".8" />
        </linearGradient>
        <linearGradient id={id + "case"}>
          <stop stopColor="#37393e" />
          <stop offset=".03" stopColor="#717479" />
          <stop offset=".07" stopColor="#42444a" />
          <stop offset=".92" stopColor="#393b40" />
          <stop offset=".97" stopColor="#5e6066" />
          <stop offset="1" stopColor="#27292e" />
        </linearGradient>
        <linearGradient id={id + "side"}>
          <stop stopColor="#24272b" />
          <stop offset=".9" stopColor="#34373c" />
          <stop offset="1" stopColor="#292b31" />
        </linearGradient>
        <linearGradient id={id + "feeder"}>
          <stop stopColor="#3c3f45" />
          <stop offset=".3" stopColor="#777b80" />
          <stop offset="1" stopColor="#3a3d42" />
        </linearGradient>
        <radialGradient id={id + "light"}>
          <stop stopColor="#79ffd0" stopOpacity=".58" />
          <stop offset="1" stopColor="#79ffd0" stopOpacity="0" />
        </radialGradient>
        <g id={id + "flange"} fill="#c3c6ca">
          <circle r="37" />
          <circle r="80" fill="none" stroke="#c3c6ca" strokeWidth="30" />
          {Array.from({ length: 8 }, (_, i) => (
            <path
              key={i}
              transform={`rotate(${i * 45})`}
              d="M-13 -68Q-6 -65 -6 -59V-44Q-6 -35 -13 -34L13 -34Q6 -35 6 -44V-59Q6 -65 13 -68Z"
            />
          ))}
          <g
            fill="none"
            stroke="#555a62"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeDasharray=".1 2.9"
          >
            <circle r="75" pathLength="96" />
            <circle r="85" pathLength="120" />
          </g>
          <rect x="-12" y="-93" width="24" height="25" rx="4" fill="#e7e8e8" />
          <path d="M-6 -88V-73M0 -88V-73M6 -88V-73" stroke="#63666c" strokeWidth="3" />
        </g>
      </defs>

      <g transform="skewY(.8)">
        <path d={dome} fill={`url(#${id}inside)`} stroke="#23262c" strokeWidth="3" />
        {centers.map((x, i) => {
          const spool = spools[i];
          return spool ? (
            <g key={i} transform={`translate(${x + depth / 2} 116)`}>
              {spool.active && (
                <ellipse cy="-57" rx="64" ry="50" opacity=".7" fill={`url(#${id}light)`} />
              )}
              <Spool id={id} spool={spool} printing={printing} index={i} />
            </g>
          ) : null;
        })}
        <path
          d={dome}
          fill={`url(#${id}glass)`}
          stroke="white"
          strokeOpacity=".35"
          strokeWidth="1.5"
        />
        <path
          d={`M${front - 8} 158 V123 C${front - 8} 56 ${front + 4} 5 ${front + 19} 5 C${width - 20} 5 ${width - 8} 48 ${width - 8} 108 V145Z`}
          fill="#13161d"
          fillOpacity=".3"
          stroke="#ffffff50"
          strokeWidth="2"
        />
        <path
          d={`M13 146V123 C13 56 23 10 37 10 H${front + 19}`}
          stroke="#ffffff5c"
          strokeWidth="2"
          fill="none"
        />

        <path
          d={`M${front - 30} 246 l52 -13 q6 -2 6 -9 V182 h-58Z`}
          fill="#1d2024"
          stroke="#464a50"
        />
        <path
          d={`M${front - 10} 155 l51 -13 q10 -2 10 7 v65 q0 10 -10 12 l-51 12Z`}
          fill={`url(#${id}side)`}
          stroke="#55585d"
        />
        <path d={`M${front - 4} 164 l55 -14`} stroke="#14171b" strokeWidth="2" />
        <rect
          x="22"
          y="225"
          width={front - 44}
          height="21"
          rx="7"
          fill="#26282d"
          stroke="#52555a"
        />
        <rect
          x="3"
          y="155"
          width={front - 6}
          height="83"
          rx="10"
          fill={`url(#${id}case)`}
          stroke="#67696e"
        />
        <rect x="25" y="165" width={front - 50} height="72" rx="3" fill="#1c1e23" />
        <rect x="28" y="167" width={front - 56} height="31" fill="#373a40" />
        <path d={`M28 195H${front - 28}`} stroke="#101217" strokeWidth="4" />
        <path d={`M28 198H${front - 28}`} stroke="#ffffff30" strokeWidth="1.5" />
        {centers.map((x, i) => (
          <g key={i} transform={`translate(${x} 166)`}>
            <rect x="-26" width="52" height="66" rx="8" fill="#141619" />
            <rect x="-22" y="3" width="44" height="29" rx="7" fill="#2d3036" />
            <rect x="-12" y="2" width="24" height="5" rx="2" fill="#777a80" />
            <path d="M-16 23V14H-9V20H9V14H16V23Z" fill="#a5773a" />
            <path d="M-8 12H8" stroke="#916c3e" strokeWidth="3" />
            <rect x="-24" y="23" width="48" height="5" rx="2.5" fill="#1a1d21" />
            <rect x="-22" y="26" width="44" height="35" rx="5" fill={`url(#${id}feeder)`} />
            {spools[i]?.active && (
              <ellipse cy="37" rx="33" ry="17" opacity=".72" fill={`url(#${id}light)`} />
            )}
            <rect
              x="-14"
              y="34"
              width="28"
              height="5"
              rx="2.5"
              fill={spools[i]?.active ? "#83ffd3" : spools[i] ? "#9da1a8" : "#27292e"}
            />
          </g>
        ))}
        <rect x="25" y="164" width={front - 50} height="3" fill="#181a1f" />
        <path d={`M24 156H${front - 24}`} stroke="#fff" strokeOpacity=".16" strokeWidth="1.5" />
        <rect x={front / 2 - 21} y="148" width="42" height="9" rx="3" fill={`url(#${id}rim)`} />
      </g>
    </svg>
  );
}

function Spool({
  id,
  spool,
  printing,
  index,
}: {
  id: string;
  spool: Filament;
  printing: boolean;
  index: number;
}) {
  // Filament volume is proportional to the cross-sectional area outside the core.
  const fraction = (spool.remaining ?? 100) / 100;
  const r = Math.sqrt(35 ** 2 + fraction * (89 ** 2 - 35 ** 2));
  const rx = r * 0.24;
  const winding = `M-30 ${-r} h60 v${2 * r} h-60 a${rx} ${r} 0 0 1 0 ${-2 * r}Z`;
  const strandId = id + "strands" + index;
  const strands = Array.from(
    { length: 32 },
    (_, i) => `M${-29 + i * 1.86} ${-r}a${rx} ${r} 0 0 0 0 ${2 * r}`,
  ).join("");
  return (
    <>
      <g transform={`translate(-33) ${faceProjection}`}>
        <circle
          r="96"
          fill={`url(#${id}rim)`}
          stroke={spool.active ? "#97fade" : "#fff4"}
          strokeWidth={spool.active ? 4 : 2}
        />
      </g>
      <g transform={`translate(-28) ${faceProjection}`}>
        <circle r="96" fill="#62666d" />
      </g>
      <path d={winding} fill={spool.color} />
      <defs>
        <path id={strandId} d={strands} />
      </defs>
      <use href={`#${strandId}`} fill="none" stroke="white" strokeOpacity=".13" strokeWidth=".75" />
      <use
        href={`#${strandId}`}
        transform="translate(.9)"
        fill="none"
        stroke="black"
        strokeOpacity=".15"
        strokeWidth=".75"
      />
      <path d={winding} fill={`url(#${id}sheen)`} />
      <g transform={`translate(28) ${faceProjection}`}>
        <circle r="96" fill={`url(#${id}rim)`} />
      </g>
      <g transform={`translate(33) ${faceProjection}`}>
        <circle r="96" fill="#62666b" />
        <circle r={r} fill={spool.color} />
        <circle r="96" fill="#12151a" fillOpacity=".56" />
        {/* Rotate in the round face's local coordinates, before projecting it into an ellipse. */}
        <g transform={`rotate(${index * 67 + 19})`}>
          <g
            className="origin-top-left motion-safe:animate-[spin_18s_linear_infinite_reverse]"
            style={{ animationPlayState: spool.active && printing ? "running" : "paused" }}
          >
            <use href={`#${id}flange`} />
          </g>
        </g>
        <circle r="28" fill="#363a41" stroke="#e8eaec" strokeWidth="3" />
        <ellipse cx="-8" rx="19" ry="26" fill="#171a20" />
        <circle
          r="96"
          fill={`url(#${id}sheen)`}
          stroke={spool.active ? "#97fade" : "#d1d4d8"}
          strokeWidth={spool.active ? 4 : 2}
        />
      </g>
    </>
  );
}
