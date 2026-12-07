import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const TAU = Math.PI * 2;

/** Deterministic PRNG so scenery doesn't jump around on rebuild. */
export function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Halves [lo, hi] `steps` times, keeping the half where `below` turns from true (towards lo) to false (towards hi); the final [lo, hi]. */
export function bisect(lo: number, hi: number, below: (x: number) => boolean, steps = 30): [number, number] {
  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2;
    if (below(mid)) lo = mid;
    else hi = mid;
  }
  return [lo, hi];
}

export function mat(color: number, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...extra });
}

/** Material options that draw a surface n steps nearer than it lies (polygon offset), so it wins against the surface it's laid on. */
export const bias = (n: number) => ({ polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n });

export function mesh(geo: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export function box(w: number, h: number, d: number, material: THREE.Material, x = 0, y = 0, z = 0) {
  return mesh(new THREE.BoxGeometry(w, h, d), material, x, y, z);
}

/** An indexed geometry from flat vertex positions (x, y, z, ...), with its normals. */
export function indexedGeo(pos: number[], idx: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** A mesh of indexedGeo(pos, idx), casting no shadow unless cast (double-sided ones would shade themselves in stripes). */
export function meshFrom(pos: number[], idx: number[], material: THREE.Material, cast = false): THREE.Mesh {
  const m = mesh(indexedGeo(pos, idx), material);
  m.castShadow = cast;
  return m;
}

/** A placer for flat pieces (facing +z) on the sides of a body hw wide: turned round for side < 0, casting no shadow. */
export function flatOn(parent: THREE.Object3D, hw: number) {
  return (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, side: number, out: number) => {
    if (side < 0) geo.rotateY(Math.PI);
    const mm = mesh(geo, m, x, y, side * (hw + out));
    mm.castShadow = false;
    parent.add(mm);
  };
}

/** Cylinder whose axis runs along X. */
export function cylX(r: number, len: number, material: THREE.Material, x = 0, y = 0, z = 0) {
  return mesh(new THREE.CylinderGeometry(r, r, len, 24).rotateZ(Math.PI / 2), material, x, y, z);
}

const sharedMaterials = new WeakSet<THREE.Material>();
/** Marks a material created once and used by every build: disposeTree leaves it and its map alone. */
export function shared<T extends THREE.Material>(m: T): T {
  sharedMaterials.add(m);
  return m;
}

/** Frees the geometry, materials and textures under obj, except shared materials and anything in `keep` (still used elsewhere). */
export function disposeTree(obj: THREE.Object3D, keep?: Set<unknown>): void {
  obj.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.Sprite || o instanceof THREE.InstancedMesh) {
      if (!keep?.has(o.geometry)) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (sharedMaterials.has(m) || keep?.has(m)) continue;
        (m as THREE.MeshStandardMaterial).map?.dispose();
        m.dispose();
      }
    }
  });
}

/** A curved slab covering ring radii [rIn, rOut] between angles a0..a1. */
export function arcSlab(rIn: number, rOut: number, a0: number, a1: number, height: number, material: THREE.Material, y = 0) {
  return mesh(arcSlabGeometry(rIn, rOut, a0, a1, height, y), material);
}

/** (caps false: no end faces, where it runs on into something that closes it) */
export function arcSlabGeometry(rIn: number, rOut: number, a0: number, a1: number, height: number, y = 0, caps = true): THREE.BufferGeometry {
  // Built as strips and two end caps, not an extruded shape: triangulating a whole ring's
  // outline on a big layout takes seconds. One segment per ~0.5 m keeps long arcs smooth.
  const n = Math.max(16, Math.ceil((Math.abs(a1 - a0) * rOut) / 0.513));
  const y0 = y;
  const y1 = y + height;
  const strip = (pt: (i: number, k: 0 | 1) => [number, number, number]) => {
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= n; i++) {
      pos.push(...pt(i, 0), ...pt(i, 1));
      if (i) idx.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    return g;
  };
  const at = (i: number, r: number, h: number): [number, number, number] => {
    const t = a0 + ((a1 - a0) * i) / n;
    return [r * Math.cos(t), h, r * Math.sin(t)];
  };
  const parts = [
    strip((i, k) => at(i, k ? rOut : rIn, y1)), // top
    strip((i, k) => at(i, k ? rIn : rOut, y0)), // bottom
    strip((i, k) => at(i, rOut, k ? y0 : y1)), // outer side
    strip((i, k) => at(i, rIn, k ? y1 : y0)), // inner side
  ];
  for (const [i, flip] of caps ? ([[0, false], [n, true]] as const) : []) {
    const c = [at(i, rIn, y0), at(i, rOut, y0), at(i, rOut, y1), at(i, rIn, y1)];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(c.flat(), 3));
    g.setIndex(flip ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
    parts.push(g);
  }
  // Each part is wound the way its normal should point, so it faces outwards
  for (const g of parts) g.computeVertexNormals();
  const geo = mergeGeometries(parts)!;
  parts.forEach((g) => g.dispose());
  return geo;
}
