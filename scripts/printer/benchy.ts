/**
 * Turns the 3DBenchy (public domain, CC0) into the small mesh the home page
 * draws when nothing is printing. Only needed again to change that drawing.
 *
 *   node scripts/printer/benchy.ts [3DBenchy.stl] [triangles]
 *
 * The file is gzipped and holds, little endian:
 *   uint32 vertices, triangles, edges; float32 millimetres per unit
 *   uint16 x, y, z per vertex; uint16 a, b, c per triangle
 *   uint16 a, b per edge worth drawing
 */
import { readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

const [
  source = "/Applications/BambuStudio.app/Contents/Resources/model/3DBenchy.stl",
  target = "6000",
] = process.argv.slice(2);
const output = new URL("../../public/benchy.mesh", import.meta.url);

/** Edges between faces that meet at more than this are drawn… */
const SHARP = Math.cos((32 * Math.PI) / 180);
/** …and followed for as long as they stay above this, so lines don't break up. */
const SOFT = Math.cos((14 * Math.PI) / 180);
/** Groups of edges smaller than this (mm) are clutter. */
const SMALLEST = 5;
/** Lines shorter than this (mm) that lead nowhere are left out. */
const STUB = 4;

type Vector = [number, number, number];
const subtract = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a: Vector): Vector => {
  const length = Math.hypot(...a) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};

function readStl(data: Buffer) {
  const points: Vector[] = [];
  const faces: Vector[] = [];
  const seen = new Map<string, number>();
  const count = data.readUInt32LE(80);
  for (let i = 0; i < count; i++) {
    const face = [0, 1, 2].map((corner) => {
      const at = 84 + i * 50 + 12 + corner * 12;
      const key = data.toString("latin1", at, at + 12);
      let index = seen.get(key);
      if (index === undefined) {
        index = points.length;
        seen.set(key, index);
        points.push([data.readFloatLE(at), data.readFloatLE(at + 4), data.readFloatLE(at + 8)]);
      }
      return index;
    }) as Vector;
    if (new Set(face).size === 3) faces.push(face);
  }
  return { points, faces };
}

/** Collapses edges, cheapest first, by how far that moves the surface. */
function simplify(points: Vector[], faces: Vector[], wanted: number) {
  // Each quadric is the upper half of a symmetric 4x4 matrix.
  const quadrics = points.map(() => new Float64Array(10));
  const around = points.map(() => new Set<number>());
  const normalOf = ([a, b, c]: Vector) =>
    cross(subtract(points[b]!, points[a]!), subtract(points[c]!, points[a]!));
  faces.forEach((face, index) => {
    const scaled = normalOf(face);
    const area = Math.hypot(...scaled);
    const [x, y, z] = normalize(scaled);
    const w = -dot([x, y, z], points[face[0]]!);
    const plane = [x * x, x * y, x * z, x * w, y * y, y * z, y * w, z * z, z * w, w * w];
    for (const corner of face) {
      around[corner]!.add(index);
      plane.forEach((value, i) => (quadrics[corner]![i]! += value * area));
    }
  });

  const costAt = (q: Float64Array, [x, y, z]: Vector) =>
    q[0]! * x * x +
    2 * (q[1]! * x * y + q[2]! * x * z + q[3]! * x + q[5]! * y * z + q[6]! * y + q[8]! * z) +
    q[4]! * y * y +
    q[7]! * z * z +
    q[9]!;

  type Collapse = { a: number; b: number; point: Vector; cost: number; stamp: number };
  const stamps = new Uint32Array(points.length);
  const heap: Collapse[] = [];
  const push = (item: Collapse) => {
    let i = heap.push(item) - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent]!.cost <= item.cost) break;
      heap[i] = heap[parent]!;
      i = parent;
    }
    heap[i] = item;
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (!last || heap.length === 0) return top;
    let i = 0;
    for (;;) {
      let child = i * 2 + 1;
      if (child >= heap.length) break;
      if (child + 1 < heap.length && heap[child + 1]!.cost < heap[child]!.cost) child++;
      if (heap[child]!.cost >= last.cost) break;
      heap[i] = heap[child]!;
      i = child;
    }
    heap[i] = last;
    return top;
  };

  const consider = (a: number, b: number) => {
    const q = quadrics[a]!.map((value, i) => value + quadrics[b]![i]!);
    const pa = points[a]!;
    const pb = points[b]!;
    const middle: Vector = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2];
    const options = [pa, pb, middle];
    // The best spot of all, unless the faces are too flat to pin one down.
    const r0: Vector = [q[0]!, q[1]!, q[2]!];
    const r1: Vector = [q[1]!, q[4]!, q[5]!];
    const r2: Vector = [q[2]!, q[5]!, q[7]!];
    const c0 = cross(r1, r2);
    const determinant = dot(r0, c0);
    if (Math.abs(determinant) > 1e-6) {
      const c1 = cross(r2, r0);
      const c2 = cross(r0, r1);
      const best = [0, 1, 2].map(
        (i) => -(c0[i]! * q[3]! + c1[i]! * q[6]! + c2[i]! * q[8]!) / determinant,
      ) as Vector;
      const length = Math.hypot(...subtract(pa, pb));
      if (Math.hypot(...subtract(best, middle)) < length * 1.5) options.push(best);
    }
    let point = middle;
    let cost = Infinity;
    for (const option of options) {
      const value = costAt(q, option);
      if (value < cost) [point, cost] = [option, value];
    }
    // A touch of length keeps flat areas from turning into slivers.
    const length = Math.hypot(...subtract(pa, pb));
    push({ a, b, point, cost: Math.max(cost, 0) + length * 1e-5, stamp: stamps[a]! + stamps[b]! });
  };

  const neighbours = (vertex: number) => {
    const found = new Set<number>();
    for (const face of around[vertex]!)
      for (const v of faces[face]!) if (v !== vertex) found.add(v);
    return found;
  };
  points.forEach((_, a) => neighbours(a).forEach((b) => a < b && consider(a, b)));

  const flips = (vertex: number, other: number, point: Vector) => {
    const facing: Vector = [0, 0, 0];
    for (const index of around[vertex]!) {
      normalOf(faces[index]!).forEach((value, i) => (facing[i]! += value));
    }
    for (const index of around[vertex]!) {
      const face = faces[index]!;
      if (face.includes(other)) continue;
      const [p, q, r] = face.map((v) => (v === vertex ? point : points[v]!)) as [
        Vector,
        Vector,
        Vector,
      ];
      const after = cross(subtract(q, p), subtract(r, p));
      const before = normalOf(face);
      // Slivers and folds left by the flattened lettering needn't keep their side.
      const folded = dot(normalize(before), normalize(facing)) < -0.5;
      if (folded) continue;
      if (Math.hypot(...before) < 1e-4) {
        if (Math.hypot(...after) > 1e-4 && dot(facing, after) < 0) return true;
        continue;
      }
      if (dot(normalize(before), normalize(after)) < 0.3) return true;
    }
    return false;
  };

  const alive = new Uint8Array(points.length).fill(1);
  let left = faces.length;
  while (left > wanted) {
    const next = pop();
    if (!next) break;
    const { a, b, point } = next;
    if (!alive[a] || !alive[b] || stamps[a]! + stamps[b]! !== next.stamp) continue;
    const near = neighbours(b);
    // Two shared neighbours or the surface would pinch.
    if ([...neighbours(a)].filter((v) => near.has(v)).length !== 2) continue;
    if (flips(a, b, point) || flips(b, a, point)) continue;
    points[a] = point;
    quadrics[b]!.forEach((value, i) => (quadrics[a]![i]! += value));
    for (const index of around[b]!) {
      const face = faces[index]!;
      if (face.includes(a)) {
        for (const v of face) around[v]!.delete(index);
        left--;
      } else {
        face[face.indexOf(b)] = a;
        around[a]!.add(index);
      }
    }
    around[b]!.clear();
    alive[b] = 0;
    stamps[a]! += 1;
    for (const v of neighbours(a)) consider(a, v);
  }

  const kept = new Map<number, number>();
  const live = new Set(around.flatMap((set) => [...set]));
  const result = [...live].map(
    (index) =>
      faces[index]!.map((v) => {
        if (!kept.has(v)) kept.set(v, kept.size);
        return kept.get(v)!;
      }) as Vector,
  );
  return { points: [...kept.keys()].map((v) => points[v]!), faces: result };
}

/** How far along the boat the stern is, at a few heights across its nameplate. */
const STERN = [
  [5.02, 58.12],
  [5.87, 58.47],
  [7.2, 58.97],
  [8, 59.24],
] as const;

/**
 * Smooths away the name on the stern and the address underneath, which are far
 * too small to read. Both are a fraction of a millimetre deep.
 */
function removeLettering(points: Vector[]) {
  for (const point of points) {
    const [x, y, z] = point;
    if (z < 0.35) point[2] = 0;
    if (y < 8.4 || y > 22.6) continue;
    const above = STERN.findIndex(([height]) => height >= z);
    if (above < 1) continue;
    const [z1, x1] = STERN[above - 1]!;
    const [z2, x2] = STERN[above]!;
    const surface = x1 + ((x2 - x1) * (z - z1)) / (z2 - z1);
    if (Math.abs(x - surface) < 0.3) point[0] = surface;
  }
}

/** The edges a draughtsman would draw: sharp, and part of something big enough. */
function findEdges(points: Vector[], faces: Vector[]) {
  const sides = new Map<number, Vector[]>();
  for (const [a, b, c] of faces) {
    const normal = normalize(
      cross(subtract(points[b]!, points[a]!), subtract(points[c]!, points[a]!)),
    );
    for (const [from, to] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const key = Math.min(from, to) * points.length + Math.max(from, to);
      sides.set(key, [...(sides.get(key) ?? []), normal]);
    }
  }
  const bends = [...sides].map(([key, normals]) => ({
    ends: [Math.floor(key / points.length), key % points.length] as const,
    bend: normals.length === 2 ? dot(normals[0]!, normals[1]!) : -1,
  }));
  const sharp = bends.filter(({ bend }) => bend < SHARP).map(({ ends }) => ends);
  const soft = bends.filter(({ bend }) => bend >= SHARP && bend < SOFT);
  const uses = new Uint16Array(points.length);
  for (const v of sharp.flat()) uses[v]! += 1;
  const direction = (from: number, to: number) => normalize(subtract(points[to]!, points[from]!));
  for (let grown = true; grown;) {
    grown = false;
    for (let end = 0; end < points.length; end++) {
      if (uses[end] !== 1) continue;
      const [a, b] = sharp.find((ends) => ends.includes(end))!;
      const heading = direction(a === end ? b : a, end);
      const next = soft
        .filter(({ ends }) => ends.includes(end))
        .map(({ ends }) => ({ ends, turn: dot(heading, direction(end, ends[0] + ends[1] - end)) }))
        .sort((p, q) => q.turn - p.turn)[0];
      if (!next || next.turn < 0.8) continue;
      soft.splice(
        soft.findIndex(({ ends }) => ends === next.ends),
        1,
      );
      sharp.push(next.ends);
      for (const v of next.ends) uses[v]! += 1;
      grown = true;
    }
  }

  for (let end = 0; end < points.length; end++) {
    const stub: (readonly [number, number])[] = [];
    let length = 0;
    for (let at = end; uses[at] === (at === end ? 1 : 2);) {
      const next = sharp.find((ends) => ends.includes(at) && !stub.includes(ends));
      if (!next) break;
      stub.push(next);
      length += Math.hypot(...subtract(points[next[0]]!, points[next[1]]!));
      at = next[0] + next[1] - at;
    }
    if (stub.length === 0 || length >= STUB) continue;
    for (const ends of stub) {
      sharp.splice(sharp.indexOf(ends), 1);
      for (const v of ends) uses[v]! -= 1;
    }
  }

  const group = points.map((_, i) => i);
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i]!)));
  for (const [a, b] of sharp) group[find(a)] = find(b);
  const boxes = new Map<number, [Vector, Vector]>();
  for (const v of sharp.flat()) {
    const point = points[v]!;
    const [low, high] = boxes.get(find(v)) ?? [point, point];
    boxes.set(find(v), [
      low.map((value, i) => Math.min(value, point[i]!)) as Vector,
      high.map((value, i) => Math.max(value, point[i]!)) as Vector,
    ]);
  }
  return sharp.filter(([a]) => {
    const [low, high] = boxes.get(find(a))!;
    return Math.hypot(...subtract(high, low)) >= SMALLEST;
  });
}

const stl = readStl(await readFile(source));
const origin = [0, 1, 2].map((i) =>
  stl.points.reduce((least, point) => Math.min(least, point[i]!), Infinity),
) as Vector;
stl.points = stl.points.map((point) => subtract(point, origin));
removeLettering(stl.points);
const { points, faces } = simplify(stl.points, stl.faces, Number(target));
const edges = findEdges(points, faces);

const axes = [0, 1, 2] as const;
const low = axes.map((i) => Math.min(...points.map((point) => point[i])));
const high = axes.map((i) => Math.max(...points.map((point) => point[i])));
const unit = Math.max(...axes.map((i) => high[i]! - low[i]!)) / 65535;

const header = Buffer.alloc(16);
header.writeUInt32LE(points.length, 0);
header.writeUInt32LE(faces.length, 4);
header.writeUInt32LE(edges.length, 8);
header.writeFloatLE(unit, 12);
const body = new Uint16Array([
  ...points.flatMap((point) => axes.map((i) => Math.round((point[i] - low[i]!) / unit))),
  ...faces.flat(),
  ...edges.flat(),
]);
const file = gzipSync(Buffer.concat([header, Buffer.from(body.buffer)]), { level: 9 });
await writeFile(output, file);
console.log(
  `${points.length} vertices, ${faces.length} triangles, ${edges.length} edges, ${(file.length / 1000).toFixed(0)} kB`,
);
