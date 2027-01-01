import * as THREE from "three";

/** Faces that meet at less than this are shaded as one smooth surface. */
const CREASE = Math.cos((40 * Math.PI) / 180);
const SECONDS_PER_TURN = 40;
/** Room around the boat for its outline. */
const MARGIN = 1.04;
/** Measured in millimetres around the boat, which is 60 mm long. */
const GRID = { size: 80, step: 10 };

const PALETTE = {
  light: {
    shade: 0x1746c7,
    lit: 0x6aa6ff,
    opacity: 0.62,
    edge: 0xf3f8ff,
    outline: 0x1a45b8,
    hidden: 0xdbe8ff,
    grid: 0x3b74e8,
    gridOpacity: 0.34,
  },
  dark: {
    shade: 0x1338a8,
    lit: 0x4f92ff,
    opacity: 0.55,
    edge: 0xe2eeff,
    outline: 0x9cc4ff,
    hidden: 0xa9cbff,
    grid: 0x6ea2ff,
    gridOpacity: 0.3,
  },
};

type Mesh = {
  positions: Float32Array<ArrayBuffer>;
  faces: Uint16Array<ArrayBuffer>;
  edges: Uint16Array<ArrayBuffer>;
};

/** Reads the file that scripts/printer/benchy.ts writes. */
export async function loadBenchy(url: string, signal: AbortSignal): Promise<Mesh> {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error(`Benchy answered ${response.status}`);
  const buffer = await new Response(
    response.body.pipeThrough(new DecompressionStream("gzip")),
  ).arrayBuffer();
  const header = new DataView(buffer);
  const vertices = header.getUint32(0, true);
  const faces = header.getUint32(4, true);
  const edges = header.getUint32(8, true);
  const unit = header.getFloat32(12, true);
  const facesAt = 16 + vertices * 6;
  return {
    positions: Float32Array.from(new Uint16Array(buffer, 16, vertices * 3), (v) => v * unit),
    faces: new Uint16Array(buffer, facesAt, faces * 3),
    edges: new Uint16Array(buffer, facesAt + faces * 6, edges * 2),
  };
}

const faceVertexShader = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalMatrix * normal;
    vView = -view.xyz;
    gl_Position = projectionMatrix * view;
  }
`;

const faceFragmentShader = /* glsl */ `
  uniform vec3 uShade;
  uniform vec3 uLit;
  uniform float uOpacity;
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vec3 n = normalize(vNormal);
    // The light stays put while the boat turns.
    float light = 0.5 + 0.5 * dot(n, normalize(vec3(-0.45, 0.8, 0.5)));
    float rim = 1.0 - max(dot(n, normalize(vView)), 0.0);
    // Like tinted glass: denser where the surface turns away.
    gl_FragColor = vec4(mix(uShade, uLit, light * light), mix(uOpacity, 1.0, rim * rim * 0.6));
  }
`;

// Each line is a quad of constant width on screen. An outline is only drawn
// where one of its two faces points at the viewer and the other points away.
const lineVertexShader = /* glsl */ `
  attribute vec3 aStart;
  attribute vec3 aEnd;
  attribute vec3 aNormalA;
  attribute vec3 aNormalB;
  attribute float aSharp;
  uniform vec2 uSize;
  uniform float uWidth;
  uniform float uOutline;
  uniform float uBias;
  varying vec2 vGround;
  varying vec3 vScreen;

  void main() {
    vec4 a = modelViewMatrix * vec4(aStart, 1.0);
    vec4 b = modelViewMatrix * vec4(aEnd, 1.0);
    vec3 eye = a.xyz + b.xyz;
    float turns = step(dot(normalMatrix * aNormalA, eye) * dot(normalMatrix * aNormalB, eye), 0.0);
    float shown = mix(aSharp, turns, uOutline);
    vGround = mix(aStart.xy, aEnd.xy, position.x);

    vec4 from = projectionMatrix * a;
    vec4 to = projectionMatrix * b;
    vec2 along = (to.xy / to.w - from.xy / from.w) * uSize;
    along = length(along) > 0.0 ? normalize(along) : vec2(1.0, 0.0);
    vec2 across = vec2(-along.y, along.x);
    vec4 p = mix(from, to, position.x);
    // Run past each end a little so corners close up.
    p.xy += (along * (position.x - 0.5) + across * position.y) * uWidth / uSize * 2.0 * p.w;
    p.z -= uBias * p.w;
    vScreen = p.xyw;
    gl_Position = shown > 0.5 ? p : vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

const lineFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uFade;
  uniform vec3 uColor;
  varying vec2 vGround;
  varying vec3 vScreen;

  void main() {
    float fade = 1.0;
    if (uFade > 0.0) {
      // Gone before the end of the grid, and before the edge of the picture.
      vec2 edge = abs(vScreen.xy / vScreen.z);
      fade -= smoothstep(0.3, 1.0, length(vGround) * uFade);
      fade *= 1.0 - smoothstep(0.7, 1.0, max(edge.x, edge.y));
    }
    gl_FragColor = vec4(uColor, uOpacity * fade);
  }
`;

/** One copy of each corner per face, with normals that stop at creases. */
function smoothFaces({ positions, faces }: Mesh) {
  const corner = (index: number) => new THREE.Vector3().fromArray(positions, faces[index]! * 3);
  const count = faces.length / 3;
  const scaled: THREE.Vector3[] = []; // length is twice the area
  const normals: THREE.Vector3[] = [];
  const around: number[][] = Array.from({ length: positions.length / 3 }, () => []);
  for (let i = 0; i < count; i++) {
    const a = corner(i * 3);
    const normal = corner(i * 3 + 1)
      .sub(a)
      .cross(corner(i * 3 + 2).sub(a));
    scaled.push(normal);
    normals.push(normal.clone().normalize());
    for (let k = 0; k < 3; k++) around[faces[i * 3 + k]!]!.push(i);
  }

  const position = new Float32Array(faces.length * 3);
  const normal = new Float32Array(faces.length * 3);
  const sum = new THREE.Vector3();
  faces.forEach((vertex, index) => {
    const own = normals[Math.floor(index / 3)]!;
    sum.set(0, 0, 0);
    for (const face of around[vertex]!) {
      if (normals[face]!.dot(own) > CREASE) sum.add(scaled[face]!);
    }
    sum.normalize().toArray(normal, index * 3);
    corner(index).toArray(position, index * 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  return { geometry, normals };
}

type Line = {
  start: THREE.Vector3;
  end: THREE.Vector3;
  /** The faces on either side. */
  sides?: [THREE.Vector3, THREE.Vector3];
  sharp: boolean;
};

function lineGeometry(lines: Line[]) {
  const geometry = new THREE.InstancedBufferGeometry();
  const quad = [0, -0.5, 0, 1, -0.5, 0, 1, 0.5, 0, 0, -0.5, 0, 1, 0.5, 0, 0, 0.5, 0];
  const up = new THREE.Vector3(0, 0, 1);
  const attribute = (pick: (line: Line) => THREE.Vector3) =>
    new THREE.InstancedBufferAttribute(
      new Float32Array(lines.flatMap((line) => pick(line).toArray())),
      3,
    );
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(quad, 3));
  geometry.setAttribute(
    "aStart",
    attribute((line) => line.start),
  );
  geometry.setAttribute(
    "aEnd",
    attribute((line) => line.end),
  );
  geometry.setAttribute(
    "aNormalA",
    attribute((line) => line.sides?.[0] ?? up),
  );
  geometry.setAttribute(
    "aNormalB",
    attribute((line) => line.sides?.[1] ?? up),
  );
  geometry.setAttribute(
    "aSharp",
    new THREE.InstancedBufferAttribute(new Float32Array(lines.map((l) => Number(l.sharp))), 1),
  );
  geometry.instanceCount = lines.length;
  return geometry;
}

function boatLines({ positions, faces, edges }: Mesh, normals: THREE.Vector3[]) {
  const total = positions.length / 3;
  const key = (a: number, b: number) => Math.min(a, b) * total + Math.max(a, b);
  const sharp = new Set<number>();
  for (let i = 0; i < edges.length; i += 2) sharp.add(key(edges[i]!, edges[i + 1]!));

  const first = new Map<number, number>();
  const lines: Line[] = [];
  for (let i = 0; i < faces.length; i++) {
    const a = faces[i]!;
    const b = faces[i % 3 === 2 ? i - 2 : i + 1]!;
    const id = key(a, b);
    const other = first.get(id);
    if (other === undefined) {
      first.set(id, Math.floor(i / 3));
      continue;
    }
    lines.push({
      start: new THREE.Vector3().fromArray(positions, a * 3),
      end: new THREE.Vector3().fromArray(positions, b * 3),
      sides: [normals[other]!, normals[Math.floor(i / 3)]!],
      sharp: sharp.has(id),
    });
  }
  return lines;
}

function gridLines() {
  const half = GRID.size / 2;
  const lines: Line[] = [];
  const add = (x1: number, y1: number, x2: number, y2: number) =>
    lines.push({
      start: new THREE.Vector3(x1, y1, 0),
      end: new THREE.Vector3(x2, y2, 0),
      sharp: true,
    });
  for (let at = -half; at <= half; at += GRID.step) {
    // Split in two so the fade is even along the line.
    add(at, -half, at, 0);
    add(at, 0, at, half);
    add(-half, at, 0, at);
    add(0, at, half, at);
  }
  return lines;
}

/** Draws the Benchy in blue glass with drafting lines, slowly turning. */
export function createBenchyScene(
  container: HTMLElement,
  mesh: Mesh,
  options: { dark: boolean; still: boolean },
) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  // Drawn at twice the size it's shown, as thin lines need it and it's tiny.
  renderer.setPixelRatio(Math.min(Math.ceil(window.devicePixelRatio) * 2, 4));
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.className = "pointer-events-none block size-full";
  container.append(canvas);

  const { geometry: faces, normals } = smoothFaces(mesh);
  const boat = lineGeometry(boatLines(mesh, normals));
  const ground = lineGeometry(gridLines());
  faces.computeBoundingBox();
  const size = faces.boundingBox!.getSize(new THREE.Vector3());

  const screen = { value: new THREE.Vector2(1, 1) };
  const lineMaterial = (width: number, settings: THREE.ShaderMaterialParameters = {}) =>
    new THREE.ShaderMaterial({
      vertexShader: lineVertexShader,
      fragmentShader: lineFragmentShader,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      ...settings,
      uniforms: {
        uSize: screen,
        uWidth: { value: width },
        uOutline: { value: 0 },
        uBias: { value: 0.0006 },
        uFade: { value: 0 },
        uOpacity: { value: 1 },
        uColor: { value: new THREE.Vector3() },
      },
    });

  const gridMaterial = lineMaterial(0.75);
  gridMaterial.uniforms.uFade!.value = 2 / GRID.size;
  // Fills in depth first, so only the nearest surface is tinted.
  const depthMaterial = new THREE.MeshBasicMaterial({ colorWrite: false });
  const faceMaterial = new THREE.ShaderMaterial({
    vertexShader: faceVertexShader,
    fragmentShader: faceFragmentShader,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uShade: { value: new THREE.Vector3() },
      uLit: { value: new THREE.Vector3() },
      uOpacity: { value: 1 },
    },
  });
  const hiddenMaterial = lineMaterial(0.5, { depthFunc: THREE.GreaterDepth });
  hiddenMaterial.uniforms.uOpacity!.value = 0.2;
  // Wide, but the boat itself covers the inner half.
  const outlineMaterial = lineMaterial(1.9);
  outlineMaterial.uniforms.uOutline!.value = 1;
  outlineMaterial.uniforms.uBias!.value = 0;
  const edgeMaterial = lineMaterial(0.75);

  const scene = new THREE.Scene();
  const turntable = new THREE.Group();
  scene.add(turntable);
  const gridMesh = new THREE.Mesh(ground, gridMaterial);
  const parts = [
    gridMesh,
    new THREE.Mesh(faces, depthMaterial),
    new THREE.Mesh(faces, faceMaterial),
    new THREE.Mesh(boat, hiddenMaterial),
    new THREE.Mesh(boat, outlineMaterial),
    new THREE.Mesh(boat, edgeMaterial),
  ];
  depthMaterial.transparent = true; // keeps it in order with the rest
  parts.forEach((part, order) => {
    part.renderOrder = order;
    part.frustumCulled = false;
    if (part !== gridMesh) part.position.set(-size.x / 2, -size.y / 2, 0);
    turntable.add(part);
  });

  const setDark = (dark: boolean) => {
    const colors = dark ? PALETTE.dark : PALETTE.light;
    const set = (uniform: THREE.IUniform | undefined, hex: number) =>
      (uniform!.value as THREE.Vector3)
        .set((hex >> 16) & 255, (hex >> 8) & 255, hex & 255)
        .divideScalar(255);
    set(faceMaterial.uniforms.uShade, colors.shade);
    set(faceMaterial.uniforms.uLit, colors.lit);
    faceMaterial.uniforms.uOpacity!.value = colors.opacity;
    set(edgeMaterial.uniforms.uColor, colors.edge);
    set(outlineMaterial.uniforms.uColor, colors.outline);
    set(hiddenMaterial.uniforms.uColor, colors.hidden);
    set(gridMaterial.uniforms.uColor, colors.grid);
    gridMaterial.uniforms.uOpacity!.value = colors.gridOpacity;
  };
  setDark(options.dark);

  const camera = new THREE.PerspectiveCamera(24, 1, 10, 1000);
  camera.up.set(0, 0, 1);
  const tilt = THREE.MathUtils.degToRad(22);
  const center = new THREE.Vector3(0, 0, size.z * 0.42);
  // Starts with the bow towards the viewer, on the left.
  turntable.rotation.z = THREE.MathUtils.degToRad(-142);

  const render = () => renderer.render(scene, camera);
  const resize = () => {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height, false);
    screen.value.set(width, height);
    camera.aspect = width / height;
    // Far enough that the boat fits whichever way it points.
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    let distance = 0;
    const sin = Math.sin(tilt);
    const cos = Math.cos(tilt);
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const reach = Math.hypot(
        mesh.positions[i]! - size.x / 2,
        mesh.positions[i + 1]! - size.y / 2,
      );
      const z = mesh.positions[i + 2]! - center.z;
      distance = Math.max(
        distance,
        (reach * MARGIN) / (half * camera.aspect) + z * sin,
        (Math.abs(z * cos - reach * sin) * MARGIN) / half + reach * cos + z * sin,
        (Math.abs(z * cos + reach * sin) * MARGIN) / half - reach * cos + z * sin,
      );
    }
    camera.position.set(0, -Math.cos(tilt), Math.sin(tilt)).multiplyScalar(distance).add(center);
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    render();
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();

  let last = 0;
  const frame = (time: number) => {
    // Picks up where it left off after a pause.
    const seconds = Math.min((time - last) / 1000, 0.1);
    last = time;
    turntable.rotation.z += (seconds / SECONDS_PER_TURN) * Math.PI * 2;
    render();
  };
  const visibility = new IntersectionObserver(([entry]) => {
    renderer.setAnimationLoop(entry?.isIntersecting && !options.still ? frame : null);
  });
  visibility.observe(container);

  return {
    setDark(dark: boolean) {
      setDark(dark);
      render();
    },
    dispose() {
      renderer.setAnimationLoop(null);
      visibility.disconnect();
      resizeObserver.disconnect();
      for (const part of parts) {
        part.geometry.dispose();
        part.material.dispose();
      }
      renderer.dispose();
      canvas.remove();
    },
  };
}
