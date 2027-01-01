import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { ToolpathHeader } from "./types";

// Filament colours are used exactly as the slicer gives them.
THREE.ColorManagement.enabled = false;

const PLATE = 256;
const LINE_WIDTH = 0.45;

export type Toolpaths = {
  header: ToolpathHeader;
  coords: Int16Array<ArrayBuffer>;
  colors: Uint8Array<ArrayBuffer>;
};

export async function loadToolpaths(url: string, signal: AbortSignal): Promise<Toolpaths> {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error(`Model answered ${response.status}`);
  const buffer = await new Response(
    response.body.pipeThrough(new DecompressionStream("gzip")),
  ).arrayBuffer();
  const length = new DataView(buffer).getUint32(0, true);
  const header: ToolpathHeader = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, 4, length)),
  );
  return {
    header,
    coords: new Int16Array(buffer, 4 + length, header.segments * 4),
    colors: new Uint8Array(buffer, 4 + length + header.segments * 8, header.segments),
  };
}

const vertexShader = /* glsl */ `
  attribute vec4 aSegment;
  attribute vec3 aLayer; // top, thickness, index
  attribute vec3 aColor;
  uniform float uLayer;
  varying vec3 vNormal;
  varying vec3 vColor;
  varying float vActive;
  varying float vIndex;

  void main() {
    vec2 a = aSegment.xy * 0.01;
    vec2 b = aSegment.zw * 0.01;
    vec2 along = b - a;
    along = length(along) > 0.0 ? normalize(along) : vec2(1.0, 0.0);
    vec2 across = vec2(-along.y, along.x);
    // Run past each end a little so corners close up.
    vec2 p = mix(a, b, position.x + 0.5)
      + along * position.x * ${(LINE_WIDTH * 0.8).toFixed(3)}
      + across * position.y * ${LINE_WIDTH.toFixed(3)};
    float z = aLayer.x + (position.z - 0.5) * aLayer.y;
    vNormal = vec3(across * normal.y, normal.z);
    vColor = aColor;
    vIndex = aLayer.z;
    vActive = 1.0 - step(0.5, abs(aLayer.z - uLayer));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, z, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uGlow;
  uniform float uBlueprint;
  varying vec3 vNormal;
  varying vec3 vColor;
  varying float vActive;
  varying float vIndex;

  void main() {
    vec3 n = normalize(vNormal);
    float key = max(dot(n, normalize(vec3(0.5, -0.7, 0.75))), 0.0);
    float fill = max(dot(n, normalize(vec3(-0.8, 0.4, 0.3))), 0.0);
    // Lifted slightly so black filament still shows its shape.
    vec3 color = (vColor * 0.94 + 0.05) * (0.46 + key * 0.6 + fill * 0.16);
    color = mix(color, vec3(1.0, 0.65, 0.19), vActive * uGlow);
    // Pale lines around the sides, like contours on a drawing.
    float line = step(mod(floor(vIndex + 0.5), 14.0), 2.5) * (1.0 - step(0.5, n.z));
    color = mix(color, vec3(0.88, 0.94, 1.0), line * uBlueprint);
    gl_FragColor = vec4(color, 1.0);
  }
`;

/** The top and two long sides of a unit box: the faces that can be seen. */
function segmentGeometry() {
  const geometry = new THREE.InstancedBufferGeometry();
  const quad = (a: number[], b: number[], c: number[], d: number[]) => [a, b, c, a, c, d].flat();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        ...quad([-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]),
        ...quad([-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]),
        ...quad([0.5, 0.5, -0.5], [-0.5, 0.5, -0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5]),
      ],
      3,
    ),
  );
  const normals = [
    [0, 0, 1],
    [0, -1, 0],
    [0, 1, 0],
  ].flatMap((normal) => Array.from({ length: 6 }, () => normal).flat());
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}

/** Draws a print up to a layer, with the rest as a faint outline. */
export function createToolpathScene(
  container: HTMLElement,
  { header, coords, colors }: Toolpaths,
  options: {
    dark: boolean;
    still: boolean;
    /** Just the print, slowly turning: no plate, and it ignores the pointer. */
    preview?: boolean;
    /** Drawn with contour lines on a small grid. */
    blueprint?: boolean;
  },
) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.className = options.preview
    ? "pointer-events-none block size-full"
    : "block size-full cursor-grab active:cursor-grabbing";
  container.append(canvas);

  const { layers, segments } = header;
  const palette = header.colors.map((color) => {
    const value = Number.parseInt(color.slice(1), 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  });
  const layerData = new Float32Array(segments * 3);
  const colorData = new Uint8Array(segments * 3);
  const ghost = new Float32Array(segments * 6);
  const bounds = new THREE.Box3();
  const point = new THREE.Vector3();
  layers.forEach(([z, height, start], index) => {
    const end = layers[index + 1]?.[2] ?? segments;
    for (let i = start; i < end; i++) {
      layerData.set([z, height, index], i * 3);
      colorData.set(palette[colors[i]!] ?? [156, 163, 175], i * 3);
      const x1 = coords[i * 4]! / 100;
      const y1 = coords[i * 4 + 1]! / 100;
      const x2 = coords[i * 4 + 2]! / 100;
      const y2 = coords[i * 4 + 3]! / 100;
      ghost.set([x1, y1, z, x2, y2, z], i * 6);
      bounds.expandByPoint(point.set(x1, y1, z)).expandByPoint(point.set(x2, y2, z));
    }
  });
  if (bounds.isEmpty()) bounds.set(new THREE.Vector3(), new THREE.Vector3(PLATE, PLATE, 10));
  bounds.min.z = 0;

  const scene = new THREE.Scene();
  const printGeometry = segmentGeometry();
  printGeometry.setAttribute("aSegment", new THREE.InstancedBufferAttribute(coords, 4));
  printGeometry.setAttribute("aLayer", new THREE.InstancedBufferAttribute(layerData, 3));
  printGeometry.setAttribute("aColor", new THREE.InstancedBufferAttribute(colorData, 3, true));
  const printMaterial = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uLayer: { value: 0 },
      uGlow: { value: 0.8 },
      uBlueprint: { value: options.blueprint ? 1 : 0 },
    },
    side: THREE.DoubleSide,
  });
  const print = new THREE.Mesh(printGeometry, printMaterial);
  print.frustumCulled = false;
  scene.add(print);

  const ghostGeometry = new THREE.BufferGeometry();
  ghostGeometry.setAttribute("position", new THREE.BufferAttribute(ghost, 3));
  const ghostMaterial = new THREE.LineBasicMaterial({
    color: options.dark ? 0xaab0c0 : 0x5b6070,
    transparent: true,
    opacity: Math.min(0.12, 8 / layers.length + 0.015),
    depthWrite: false,
  });
  const ghostLines = new THREE.LineSegments(ghostGeometry, ghostMaterial);
  ghostLines.frustumCulled = false;
  scene.add(ghostLines);

  const gridColors = options.blueprint
    ? options.dark
      ? [0x2c4f8f, 0x24395f]
      : [0x9dc0fa, 0xc7dcfc]
    : options.dark
      ? [0x3a3d47, 0x2b2e37]
      : [0xd5d7dd, 0xe4e5ea];
  const grid = new THREE.GridHelper(
    options.blueprint ? 70 : PLATE,
    options.blueprint ? 10 : 8,
    gridColors[0],
    gridColors[1],
  );
  grid.rotation.x = Math.PI / 2;
  grid.position.set(PLATE / 2, PLATE / 2, -0.05);
  grid.visible = !options.preview || Boolean(options.blueprint);
  scene.add(grid);

  const camera = new THREE.PerspectiveCamera(32, 1, 1, 4000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, canvas);
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  controls.target.copy(sphere.center);
  controls.enableZoom = false; // the wheel keeps scrolling the page
  controls.enablePan = false;
  controls.enabled = !options.preview;
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI / 2 - 0.05;
  controls.autoRotate = !options.still;
  controls.autoRotateSpeed = options.preview ? 1.5 : 0.6;
  // A vertical swipe scrolls the page; a horizontal one turns the model.
  canvas.style.touchAction = "pan-y";

  const direction = new THREE.Vector3(0.55, -0.95, 0.6).normalize();
  const resize = () => {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    const half = THREE.MathUtils.degToRad(camera.fov / 2);
    const fit = Math.min(half, Math.atan(Math.tan(half) * camera.aspect));
    const distance = (Math.max(sphere.radius, 20) / Math.sin(fit)) * 0.86;
    if (camera.position.lengthSq() > 0)
      direction.subVectors(camera.position, sphere.center).normalize();
    camera.position.copy(sphere.center).addScaledVector(direction, distance);
    camera.updateProjectionMatrix();
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();

  const visibility = new IntersectionObserver(([entry]) => {
    renderer.setAnimationLoop(entry?.isIntersecting ? frame : null);
  });
  visibility.observe(container);

  function frame(time: number) {
    printMaterial.uniforms.uGlow!.value = options.still ? 0.8 : 0.7 + Math.sin(time / 500) * 0.25;
    controls.update();
    renderer.render(scene, camera);
  }

  return {
    /** Shows layers 1 to `layer`. `active` highlights the last one. */
    setLayer(layer: number, active: boolean) {
      const shown = layers[layer]?.[2] ?? segments;
      printGeometry.instanceCount = shown;
      print.visible = shown > 0;
      printMaterial.uniforms.uLayer!.value = active ? layer - 1 : -10;
      ghostGeometry.setDrawRange(shown * 2, (segments - shown) * 2);
    },
    dispose() {
      renderer.setAnimationLoop(null);
      visibility.disconnect();
      resizeObserver.disconnect();
      controls.dispose();
      printGeometry.dispose();
      printMaterial.dispose();
      ghostGeometry.dispose();
      ghostMaterial.dispose();
      grid.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
