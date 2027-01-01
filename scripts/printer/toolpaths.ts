import type { ToolpathHeader } from "../../src/printer/types.ts";

// Only what's visible from outside. Infill and inner walls are most of the
// file and would be hidden anyway.
const VISIBLE = new Set(["Outer wall", "Overhang wall", "Top surface", "Brim"]);
const MAX_SEGMENTS = 250_000;

type Line = { points: number[]; color: number };
type Layer = { z: number; height: number; lines: Line[] };

/** Reads the layer count from the top of a sliced file without parsing it all. */
export function readLayerCount(head: string) {
  const match = /^; total layer number: (\d+)/m.exec(head);
  return match ? Number(match[1]) : null;
}

export function encodeToolpaths(gcode: string): Uint8Array {
  const { layers, colors } = parse(gcode);

  for (let tolerance = 0.03; ; tolerance *= 2) {
    const encoded = encode(layers, colors, tolerance);
    if (encoded.segments <= MAX_SEGMENTS || tolerance > 1) return encoded.bytes;
  }
}

function parse(gcode: string) {
  const colors = (/^; filament_colour = (.+)$/m.exec(gcode)?.[1] ?? "#9ca3af")
    .split(";")
    .map((color) => color.trim().slice(0, 7));
  const first = Number(/^; filament: (\d+)/m.exec(gcode)?.[1] ?? 1) - 1;

  const layers: Layer[] = [];
  let layer: Layer | null = null;
  let line: Line | null = null;
  let visible = false;
  let color = first < colors.length ? first : 0;
  let x = 0;
  let y = 0;

  for (const raw of gcode.split("\n")) {
    if (raw.startsWith("; CHANGE_LAYER")) {
      layer = { z: 0, height: 0.2, lines: [] };
      layers.push(layer);
      line = null;
      visible = false;
    } else if (raw.startsWith("; Z_HEIGHT: ") && layer) {
      layer.z = Number(raw.slice(12));
    } else if (raw.startsWith("; LAYER_HEIGHT: ") && layer) {
      // Repeated mid-layer for bridges; the first one is the layer's own.
      if (layer.lines.length === 0) layer.height = Number(raw.slice(16));
    } else if (raw.startsWith("; FEATURE: ")) {
      visible = VISIBLE.has(raw.slice(11).trim());
      line = null;
    } else if (/^T\d+/.test(raw)) {
      // Larger numbers are machine commands, not filaments.
      const tool = Number.parseInt(raw.slice(1), 10);
      if (tool < colors.length) color = tool;
      line = null;
    } else if (/^G[0-3] /.test(raw)) {
      const args: Record<string, number> = {};
      for (const word of raw.split(";")[0]!.trim().split(/\s+/).slice(1)) {
        args[word[0]!] = Number(word.slice(1));
      }
      const nextX = args.X ?? x;
      const nextY = args.Y ?? y;
      const moved = nextX !== x || nextY !== y;
      const arc = raw[1] === "2" || raw[1] === "3";

      if (layer && visible && (args.E ?? 0) > 0 && (moved || arc)) {
        if (!line) {
          line = { points: [x, y], color };
          layer.lines.push(line);
        }
        if (arc) addArc(line.points, x, y, nextX, nextY, args.I ?? 0, args.J ?? 0, raw[1] === "2");
        else line.points.push(nextX, nextY);
      } else if (moved) {
        line = null;
      }
      x = nextX;
      y = nextY;
    }
  }

  return { layers, colors };
}

function addArc(
  out: number[],
  x: number,
  y: number,
  endX: number,
  endY: number,
  i: number,
  j: number,
  clockwise: boolean,
) {
  const centerX = x + i;
  const centerY = y + j;
  const radius = Math.hypot(i, j);
  const from = Math.atan2(y - centerY, x - centerX);
  let sweep = Math.atan2(endY - centerY, endX - centerX) - from;
  if (clockwise && sweep >= -1e-9) sweep -= Math.PI * 2;
  if (!clockwise && sweep <= 1e-9) sweep += Math.PI * 2;
  const steps = Math.max(1, Math.ceil(Math.abs(sweep) / 0.2));
  for (let step = 1; step < steps; step++) {
    const angle = from + (sweep * step) / steps;
    out.push(centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius);
  }
  out.push(endX, endY);
}

/** Ramer–Douglas–Peucker, iterative so long spirals can't overflow the stack. */
function simplify(points: number[], tolerance: number) {
  const last = points.length / 2 - 1;
  const keep = new Uint8Array(last + 1);
  keep[0] = keep[last] = 1;
  const stack: [number, number][] = [[0, last]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    const ax = points[a * 2]!;
    const ay = points[a * 2 + 1]!;
    const dx = points[b * 2]! - ax;
    const dy = points[b * 2 + 1]! - ay;
    const lengthSquared = dx * dx + dy * dy;
    let worst = 0;
    let index = -1;
    for (let i = a + 1; i < b; i++) {
      const px = points[i * 2]! - ax;
      const py = points[i * 2 + 1]! - ay;
      const t = lengthSquared ? Math.min(1, Math.max(0, (px * dx + py * dy) / lengthSquared)) : 0;
      const distance = Math.hypot(px - t * dx, py - t * dy);
      if (distance > worst) {
        worst = distance;
        index = i;
      }
    }
    if (worst > tolerance) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => keep[i >> 1]);
}

function encode(layers: Layer[], colors: string[], tolerance: number) {
  const coords: number[] = [];
  const indexes: number[] = [];
  const header: ToolpathHeader = { version: 1, colors, segments: 0, layers: [] };

  for (const { z, height, lines } of layers) {
    header.layers.push([z, height, indexes.length]);
    for (const { points, color } of lines) {
      const p = simplify(points, tolerance).map((value) => Math.round(value * 100));
      for (let i = 0; i + 3 < p.length; i += 2) {
        coords.push(p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!);
        indexes.push(color);
      }
    }
  }
  header.segments = indexes.length;

  // Padded so the int16s that follow are aligned.
  let json = JSON.stringify(header);
  json += " ".repeat((4 - (Buffer.byteLength(json) % 4)) % 4);
  const length = Buffer.alloc(4);
  length.writeUInt32LE(Buffer.byteLength(json));

  return {
    segments: indexes.length,
    bytes: new Uint8Array(
      Buffer.concat([
        length,
        Buffer.from(json),
        Buffer.from(Int16Array.from(coords).buffer),
        Buffer.from(indexes),
      ]),
    ),
  };
}
