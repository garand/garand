export const PRINTER_STATES = [
  "printing",
  "paused",
  "preparing",
  "finished",
  "failed",
  "idle",
] as const;

export type PrinterState = (typeof PRINTER_STATES)[number];

/** A spool loaded in the printer. */
export type Filament = {
  /** Where it's loaded, such as "AMS 1". Spools with the same unit are grouped. */
  unit: string;
  material: string;
  /** As #rrggbb. */
  color: string;
  /** Percent left, when the printer knows. */
  remaining: number | null;
  active: boolean;
};

export type FilamentUnit = {
  name: string;
  /** Percent relative humidity. */
  humidity: number | null;
  dryingMinutesLeft: number | null;
};

/** "hls" is our own video, played from the address of its playlist. */
export type Camera =
  | { service: "hls"; url: string }
  | { service: "twitch" | "youtube"; channel: string };

/** What the bridge script (scripts/printer/bridge.ts) reports. Everything here is public. */
export type PrinterStatus = {
  state: PrinterState;
  name: string | null;
  percent: number | null;
  minutesLeft: number | null;
  layer: number | null;
  totalLayers: number | null;
  nozzle: number | null;
  nozzleTarget: number | null;
  bed: number | null;
  bedTarget: number | null;
  chamber: number | null;
  /** Percent of normal speed. */
  speed: number | null;
  /** Part cooling fan, in percent. */
  fan: number | null;
  filaments: Filament[];
  units: FilamentUnit[];
  /** Identifies the toolpaths for this print, served by /api/printer/model. */
  modelId: string | null;
  /** Where the camera is live right now, or null when it's off. */
  camera: Camera | null;
};

export type PrinterSnapshot = {
  /** False when the bridge hasn't reported recently. */
  online: boolean;
  status: PrinterStatus | null;
};

/**
 * Toolpath file: a uint32 header length, this header as JSON, then for every
 * segment four int16s (x1 y1 x2 y2, in 0.01 mm), then one colour index byte
 * per segment. Segments are in print order.
 */
export type ToolpathHeader = {
  version: 1;
  colors: string[];
  segments: number;
  /** One entry per layer: top height in mm, thickness in mm, and first segment. */
  layers: [z: number, height: number, start: number][];
};
