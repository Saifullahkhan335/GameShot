import * as THREE from "three";
import type { BlockKind } from "@game/shared";

// Look & feel: a bright, stylised daytime look — gradient sky with a sun and drifting
// clouds, image-based ambient light from that sky, and procedural surface textures.
// Textures are mostly light grey detail that gets multiplied by each block's colour,
// so per-building colour overrides in the map still work.

// --- Sky -------------------------------------------------------------------

export const SUN_DIR = new THREE.Vector3(0.45, 0.75, 0.3).normalize();
export const SKY = {
  top: new THREE.Color(0x2f7fe6),
  horizon: new THREE.Color(0xcfe4f7),
  ground: new THREE.Color(0x9a9286),
};

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww; // always at the far plane
  }
`;

const skyFragment = /* glsl */ `
  uniform vec3 top;
  uniform vec3 horizon;
  uniform vec3 ground;
  uniform vec3 sunDir;
  uniform float time;
  varying vec3 vDir;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = mix(horizon, top, pow(clamp(h, 0.0, 1.0), 0.55));
    col = mix(col, ground, smoothstep(0.0, -0.12, h));

    float s = max(dot(d, sunDir), 0.0);
    // Soft clouds projected onto a flat layer above the arena
    if (h > 0.0) {
      vec2 uv = d.xz / (h + 0.12) * 0.9 + vec2(time * 0.006, time * 0.002);
      float n = fbm(uv);
      float c = smoothstep(0.48, 0.78, n) * smoothstep(0.0, 0.22, h);
      vec3 cloud = mix(vec3(0.78, 0.83, 0.9), vec3(1.0), smoothstep(0.45, 0.9, n)) * (1.0 + 0.25 * pow(s, 6.0));
      col = mix(col, cloud, c * 0.9);
    }
    // Sun disc (bright enough to bloom) and a warm halo
    col += vec3(1.0, 0.92, 0.75) * (smoothstep(0.9993, 0.9997, s) * 12.0 + pow(s, 10.0) * 0.25);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createSky() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      top: { value: SKY.top },
      horizon: { value: SKY.horizon },
      ground: { value: SKY.ground },
      sunDir: { value: SUN_DIR },
      time: { value: 0 },
    },
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  mesh.raycast = () => {};
  return mesh;
}

/** Bakes the sky into a prefiltered environment map, used for ambient light and reflections. */
export function createEnvironment(renderer: THREE.WebGLRenderer) {
  const scene = new THREE.Scene();
  const sky = createSky();
  // Tone mapping must not be baked into the env map
  sky.material.toneMapped = false;
  scene.add(sky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(scene, 0.02, 0.1, 1000).texture;
  pmrem.dispose();
  sky.geometry.dispose();
  sky.material.dispose();
  return env;
}

// --- Procedural textures ---------------------------------------------------

let seed = 1337;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

/** Tileable value noise (fbm), values ~0..1. `cells` = lattice cells across the first octave. */
function tileNoise(size: number, cells: number, octaves = 4) {
  const out = new Float32Array(size * size);
  let amp = 0.5;
  let total = 0;
  for (let o = 0; o < octaves; o++, cells *= 2, amp *= 0.5) {
    const lattice = new Float32Array(cells * cells).map(rand);
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * cells;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      const r0 = (y0 % cells) * cells;
      const r1 = ((y0 + 1) % cells) * cells;
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * cells;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const c0 = x0 % cells;
        const c1 = (x0 + 1) % cells;
        const a = lattice[r0 + c0]! + (lattice[r0 + c1]! - lattice[r0 + c0]!) * sx;
        const b = lattice[r1 + c0]! + (lattice[r1 + c1]! - lattice[r1 + c0]!) * sx;
        out[y * size + x]! += (a + (b - a) * sy) * amp;
      }
    }
    total += amp;
  }
  for (let i = 0; i < out.length; i++) out[i]! /= total;
  return out;
}

type Painter = (g: CanvasRenderingContext2D, size: number) => void;

/**
 * Builds a canvas texture: grey value `base` ± `contrast` of fbm noise, plus optional
 * shapes painted on top (seams, planks…). `metres` is how much world space one tile covers.
 */
function makeTexture(opts: {
  size?: number;
  base: number;
  contrast: number;
  cells: number;
  speckle?: number;
  tint?: [number, number, number];
  paint?: Painter;
}) {
  const size = opts.size ?? 512;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const img = g.createImageData(size, size);
  const n = tileNoise(size, opts.cells);
  const [tr, tg, tb] = opts.tint ?? [1, 1, 1];
  for (let i = 0; i < n.length; i++) {
    let v = opts.base + (n[i]! - 0.5) * 2 * opts.contrast;
    if (opts.speckle) v += (rand() - 0.5) * opts.speckle;
    v = Math.max(0, Math.min(1, v)) * 255;
    img.data[i * 4] = v * tr;
    img.data[i * 4 + 1] = v * tg;
    img.data[i * 4 + 2] = v * tb;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  opts.paint?.(g, size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

const line = (g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, style: string, w: number) => {
  g.strokeStyle = style;
  g.lineWidth = w;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
};

/** Concrete panels with seams and tie holes (perimeter walls, cover). 4 m per tile. */
const panelPaint: Painter = (g, s) => {
  for (const p of [0, s / 2]) {
    line(g, p + 1, 0, p + 1, s, "rgba(0,0,0,0.35)", 3);
    line(g, p + 4, 0, p + 4, s, "rgba(255,255,255,0.12)", 2);
  }
  line(g, 0, s / 2, s, s / 2, "rgba(0,0,0,0.22)", 2);
  g.fillStyle = "rgba(0,0,0,0.35)";
  for (const x of [s / 8, (3 * s) / 8, (5 * s) / 8, (7 * s) / 8])
    for (const y of [s / 4, (3 * s) / 4]) {
      g.beginPath();
      g.arc(x, y, 3.5, 0, Math.PI * 2);
      g.fill();
    }
};

/** Floor tiles, 1 m each (4 per texture). */
const tilePaint: Painter = (g, s) => {
  const t = s / 4;
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      g.fillStyle = `rgba(${rand() > 0.5 ? "255,255,255" : "0,0,0"},${0.03 + rand() * 0.05})`;
      g.fillRect(i * t, j * t, t, t);
    }
  for (let i = 0; i <= 4; i++) {
    line(g, i * t, 0, i * t, s, "rgba(0,0,0,0.3)", 3);
    line(g, 0, i * t, s, i * t, "rgba(0,0,0,0.3)", 3);
  }
};

/** Vertical corrugation for shipping containers (ribs every ~0.25 m on a 2 m tile). */
const corrugatedPaint: Painter = (g, s) => {
  const ribs = 8;
  const w = s / ribs;
  for (let i = 0; i < ribs; i++) {
    const grad = g.createLinearGradient(i * w, 0, (i + 1) * w, 0);
    grad.addColorStop(0, "rgba(0,0,0,0.28)");
    grad.addColorStop(0.3, "rgba(255,255,255,0.16)");
    grad.addColorStop(0.55, "rgba(255,255,255,0.05)");
    grad.addColorStop(1, "rgba(0,0,0,0.2)");
    g.fillStyle = grad;
    g.fillRect(i * w, 0, w, s);
  }
};

/** Wooden crate face: planks inside a frame with a cross brace (mapped 0..1 per face). */
const cratePaint: Painter = (g, s) => {
  const planks = 5;
  for (let i = 0; i < planks; i++) {
    g.fillStyle = `rgba(${rand() > 0.5 ? "255,240,220" : "40,20,0"},${0.05 + rand() * 0.08})`;
    g.fillRect(0, (i * s) / planks, s, s / planks);
    line(g, 0, (i * s) / planks, s, (i * s) / planks, "rgba(40,20,0,0.45)", 3);
  }
  const f = s * 0.11;
  g.fillStyle = "rgba(255,235,200,0.18)";
  g.fillRect(0, 0, s, f);
  g.fillRect(0, s - f, s, f);
  g.fillRect(0, 0, f, s);
  g.fillRect(s - f, 0, f, s);
  g.strokeStyle = "rgba(40,20,0,0.5)";
  g.lineWidth = 3;
  g.strokeRect(f, f, s - 2 * f, s - 2 * f);
  g.strokeRect(1.5, 1.5, s - 3, s - 3);
  g.save();
  g.beginPath();
  g.rect(f, f, s - 2 * f, s - 2 * f);
  g.clip();
  line(g, f, s - f, s - f, f, "rgba(255,235,200,0.2)", f * 0.9);
  line(g, f, s - f + f * 0.45, s - f + f * 0.45, f, "rgba(40,20,0,0.35)", 3);
  g.restore();
};

/** Gravel speckles for flat roofs. */
const roofPaint: Painter = (g, s) => {
  g.fillStyle = "rgba(0,0,0,0.25)";
  for (let i = 0; i < 1400; i++) g.fillRect(rand() * s, rand() * s, 2, 2);
  g.fillStyle = "rgba(255,255,255,0.18)";
  for (let i = 0; i < 900; i++) g.fillRect(rand() * s, rand() * s, 2, 2);
};

interface Surface {
  map: THREE.Texture;
  /** World metres per texture tile; 0 = map each face 0..1 (crates). */
  metres: number;
  roughness: number;
  metalness?: number;
  bump: number;
}

let surfaces: Record<BlockKind | "ground" | "interior", Surface> | null = null;

function getSurfaces() {
  if (surfaces) return surfaces;
  const concrete = makeTexture({ base: 0.86, contrast: 0.09, cells: 6, speckle: 0.05 });
  const panels = makeTexture({ base: 0.86, contrast: 0.08, cells: 6, speckle: 0.05, paint: panelPaint });
  surfaces = {
    perimeter: { map: panels, metres: 6, roughness: 0.9, bump: 1.5 },
    wall: { map: makeTexture({ base: 0.9, contrast: 0.05, cells: 8, speckle: 0.03 }), metres: 3, roughness: 0.85, bump: 0.8 },
    floor: { map: concrete, metres: 4, roughness: 0.9, bump: 0.6 },
    roof: { map: makeTexture({ base: 0.75, contrast: 0.1, cells: 8, paint: roofPaint }), metres: 3, roughness: 0.95, bump: 1 },
    stairs: { map: concrete, metres: 2, roughness: 0.9, bump: 0.6 },
    cover: { map: panels, metres: 4, roughness: 0.9, bump: 1.5 },
    crate: {
      map: makeTexture({ size: 256, base: 0.88, contrast: 0.12, cells: 3, tint: [1, 0.97, 0.92], paint: cratePaint }),
      metres: 0,
      roughness: 0.8,
      bump: 2,
    },
    container: {
      map: makeTexture({ size: 256, base: 0.88, contrast: 0.08, cells: 4, speckle: 0.04, paint: corrugatedPaint }),
      metres: 2,
      roughness: 0.6,
      metalness: 0.25,
      bump: 3,
    },
    ground: {
      map: makeTexture({ size: 1024, base: 0.8, contrast: 0.16, cells: 6, speckle: 0.08 }),
      metres: 12,
      roughness: 1,
      bump: 1,
    },
    interior: { map: makeTexture({ base: 0.9, contrast: 0.05, cells: 4, speckle: 0.03, paint: tilePaint }), metres: 4, roughness: 0.7, bump: 1 },
  };
  return surfaces;
}

const materials = new Map<string, THREE.MeshStandardMaterial>();

/** Shared material for a surface kind and colour. */
export function surfaceMaterial(kind: BlockKind | "ground" | "interior", color: number) {
  const key = `${kind}:${color}`;
  let m = materials.get(key);
  if (!m) {
    const s = getSurfaces()[kind];
    m = new THREE.MeshStandardMaterial({
      color,
      map: s.map,
      bumpMap: s.map,
      bumpScale: s.bump,
      roughness: s.roughness,
      metalness: s.metalness ?? 0,
    });
    materials.set(key, m);
  }
  return m;
}

/** Metres per tile for a surface kind (0 = per-face mapping). */
export const surfaceScale = (kind: BlockKind | "ground" | "interior") => getSurfaces()[kind].metres;

/**
 * Rewrites a box's UVs from world position ("box mapping"), so textures keep a constant
 * real-world size and line up across neighbouring wall pieces.
 */
export function worldUVs(geometry: THREE.BufferGeometry, offset: THREE.Vector3, metres: number) {
  if (metres <= 0) return;
  const pos = geometry.attributes.position!;
  const nor = geometry.attributes.normal!;
  const uv = geometry.attributes.uv!;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + offset.x;
    const y = pos.getY(i) + offset.y;
    const z = pos.getZ(i) + offset.z;
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    if (ny > 0.5) uv.setXY(i, x / metres, z / metres);
    else if (nx > 0.5) uv.setXY(i, z / metres, y / metres);
    else uv.setXY(i, x / metres, y / metres);
  }
  uv.needsUpdate = true;
}
