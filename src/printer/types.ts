export const PRINTER_STATES = [
  "printing",
  "paused",
  "preparing",
  "finished",
  "failed",
  "idle",
] as const;

export type PrinterState = (typeof PRINTER_STATES)[number];

/** What the bridge script (scripts/printer/bridge.ts) reports. Everything here is public. */
export type PrinterStatus = {
  state: PrinterState;
  name: string | null;
  percent: number | null;
  minutesLeft: number | null;
  layer: number | null;
  totalLayers: number | null;
  nozzle: number | null;
  bed: number | null;
  chamber: number | null;
  /** Identifies the toolpaths for this print, served by /api/printer/model. */
  modelId: string | null;
  /** Whether the camera is being sent to YouTube right now. */
  streaming: boolean;
  youtubeChannel: string | null;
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
