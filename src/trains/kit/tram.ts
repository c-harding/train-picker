import * as THREE from 'three';
import { mat, mesh } from '../../util';
import { stock } from '../../stock';
import { consist } from '../consist';
import { branded, dotMatrix } from './lettering';
import { roundedRect } from './parts';
import { uprightOn } from './nose';

/** A tram's destination displays: their dot-matrix capitals' height and their colour, lit. */
interface DestinationLook {
  cap: number;
  color: number;
}

/**
 * A tram's body swept along x in pieces between `cuts` (in order along x): its section extruded,
 * and the roof's flat top over it, a centimetre thick on the section's top, `topHw` either side of
 * the middle. Each piece is then narrowed by narrowAt(x) and its heights moved by lift(y, x), if
 * given; `steps` lengthwise, so it can bend with them.
 */
export function sweptBody(g: THREE.Group, section: THREE.Shape, cuts: number[], o: { topHw: number; narrowAt: (x: number) => number; lift?: (y: number, x: number) => number; steps: (x0: number, x1: number) => number; body: THREE.Material; roof: THREE.Material }): void {
  const D = consist.dim;
  const warp = (geo: THREE.BufferGeometry) => {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      p.setXYZ(i, x, o.lift ? o.lift(p.getY(i), x) : p.getY(i), p.getZ(i) * o.narrowAt(x));
    }
  };
  for (let i = 1; i < cuts.length; i++) {
    const [x0, x1] = [cuts[i - 1], cuts[i]];
    if (x1 - x0 < 1e-6) continue;
    const steps = o.steps(x0, x1);
    const geo = new THREE.ExtrudeGeometry(section, { depth: x1 - x0, bevelEnabled: false, curveSegments: 6, steps }).rotateY(Math.PI / 2).translate(x0, 0, 0);
    const top = new THREE.BoxGeometry(x1 - x0, 0.01, 2 * o.topHw, steps).translate((x0 + x1) / 2, D.eaves + D.roofRise + 0.005, 0);
    for (const piece of [geo, top]) {
      warp(piece);
      piece.computeVertexNormals();
    }
    g.add(mesh(geo, o.body));
    g.add(mesh(top, o.roof));
  }
}

/** The frame's border round a door's leaves, and the gap between two. */
const LEAF_BORDER = 0.04;
const LEAF_GAP = 0.03;
/** A door's leaves, w wide over its frame at x: each one's middle and width. */
export function doorLeaves(x: number, w: number, leaves: number): { x: number; w: number }[] {
  const lw = (w - 2 * LEAF_BORDER - (leaves - 1) * LEAF_GAP) / leaves;
  return Array.from({ length: leaves }, (_, i) => ({ x: x - w / 2 + LEAF_BORDER + lw / 2 + i * (lw + LEAF_GAP), w: lw }));
}

/**
 * A side destination display at x, w wide, from y0 to y1: a black plate with rounded corners on
 * each side, put there by `plate` (its outline, centred), the destination lit on it, `margin` in
 * from its ends, standing z out from the car's middle.
 */
export function sideDestination(g: THREE.Group, look: DestinationLook, black: number, d: { x: number; w: number; y0: number; y1: number; margin: number; z: number }, plate: (outline: THREE.Shape, m: THREE.Material, side: number) => void): void {
  // (no depth offset: it would hide the lettering in front of it when seen at a glancing angle)
  const m = mat(black, { roughness: 0.5 });
  for (const side of [-1, 1]) plate(roundedRect(d.w, d.y1 - d.y0, 0.02) as THREE.Shape, m, side);
  branded(g, (b) => {
    const words = dotMatrix(stock.lettering, { cap: look.cap, maxW: d.w - d.margin, fill: d.w - d.margin, color: look.color });
    if (!words) return;
    for (const side of [1, -1]) {
      const w = words.clone();
      w.position.set(d.x, (d.y0 + d.y1) / 2, side * d.z);
      w.rotation.y = side > 0 ? 0 : Math.PI;
      b.add(w);
    }
  });
}

/** A front destination display's lettering, lit, at p (its middle), facing n, at most maxW wide. */
export function frontDestination(g: THREE.Group, look: DestinationLook, maxW: number, p: THREE.Vector3, n: THREE.Vector3): void {
  branded(g, (b) => {
    const words = dotMatrix(stock.lettering, { cap: look.cap, maxW, fill: maxW, color: look.color });
    if (!words) return;
    words.position.copy(p);
    uprightOn(words, n);
    b.add(words);
  });
}

/**
 * Cuts away everything under root below a sloping line in side view, y = cut(x) (straight, in
 * root's frame; root not yet placed): each mesh keeps the part of each triangle above it, and
 * one wholly below goes. Then closes the cut with a flat face along it in `m`, as wide as what
 * the cut went through at each x.
 */
export function cutBelow(root: THREE.Object3D, cut: (x: number) => number, m: THREE.Material): void {
  const [c0, slope] = [cut(0), cut(1) - cut(0)];
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  // (where the cut went through each mesh's triangles: x and |z| in root's frame)
  const through: [number, number][] = [];
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh) && meshes.push(o));
  const v = new THREE.Vector3();
  const box = new THREE.Box3();
  for (const o of meshes) {
    const frame = toRoot.clone().multiply(o.matrixWorld);
    // (a mesh wholly above the cut, by its bounds' corners, is left as it is)
    const src = o.geometry as THREE.BufferGeometry;
    if (!src.boundingBox) src.computeBoundingBox();
    box.copy(src.boundingBox!);
    let lowest = Infinity;
    for (let k = 0; k < 8; k++) {
      v.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z).applyMatrix4(frame);
      lowest = Math.min(lowest, v.y - (c0 + slope * v.x));
    }
    if (lowest > 1e-6) continue;
    const pos = src.getAttribute('position');
    // (the triangles' corners: through the index, if any)
    const index = src.index;
    const vi = index ? (f: number) => index.getX(f) : (f: number) => f;
    const corners = index ? index.count : pos.count;
    // (each corner's height above the cut, and where it is in root's frame: x and z)
    const d = new Float64Array(pos.count);
    const at = new Float64Array(2 * pos.count);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(frame);
      at[2 * i] = v.x;
      at[2 * i + 1] = v.z;
      d[i] = v.y - (c0 + slope * v.x);
    }
    if (d.every((h) => h >= 0)) continue;
    const names = Object.keys(src.attributes);
    const out: Record<string, number[]> = Object.fromEntries(names.map((n) => [n, []]));
    const attrs = names.map((n) => [out[n], src.getAttribute(n)] as const);
    const push = (i: number, j: number, t: number) => {
      for (const [o, a] of attrs)
        for (let k = 0; k < a.itemSize; k++) {
          const ai = a.getComponent(i, k);
          o.push(ai + (a.getComponent(j, k) - ai) * t);
        }
    };
    // (each group's triangles clipped in turn, so a mesh of several materials keeps them)
    const groups = src.groups.length && Array.isArray(o.material) ? src.groups : [{ start: 0, count: corners, materialIndex: 0 }];
    const kept: { start: number; count: number; materialIndex?: number }[] = [];
    for (const gr of groups) {
      const start = out.position.length / 3;
      for (let f = gr.start; f < gr.start + gr.count; f += 3) {
        // The triangle's corners above the cut, and where its edges cross it
        const poly: [number, number, number][] = [];
        for (let k = 0; k < 3; k++) {
          const [i, j] = [vi(f + k), vi(f + ((k + 1) % 3))];
          if (d[i] >= 0) poly.push([i, i, 0]);
          if (d[i] >= 0 !== d[j] >= 0) {
            const t = d[i] / (d[i] - d[j]);
            poly.push([i, j, t]);
            through.push([at[2 * i] + (at[2 * j] - at[2 * i]) * t, Math.abs(at[2 * i + 1] + (at[2 * j + 1] - at[2 * i + 1]) * t)]);
          }
        }
        for (let k = 1; k + 1 < poly.length; k++) for (const q of [poly[0], poly[k], poly[k + 1]]) push(...q);
      }
      kept.push({ start, count: out.position.length / 3 - start, materialIndex: gr.materialIndex });
    }
    const cutGeo = new THREE.BufferGeometry();
    for (const n of names) cutGeo.setAttribute(n, new THREE.Float32BufferAttribute(out[n], src.getAttribute(n).itemSize));
    if (Array.isArray(o.material)) for (const gr of kept) cutGeo.addGroup(gr.start, gr.count, gr.materialIndex);
    src.dispose();
    o.geometry = cutGeo;
  }
  if (!through.length) return;
  // The face: across the widest cut at each step along x (2 cm), in the cut's plane
  const STEP = 0.02;
  const x0 = through.reduce((lo, p) => Math.min(lo, p[0]), Infinity);
  const widest = new Map<number, [number, number]>();
  for (const [x, z] of through) {
    const i = Math.round((x - x0) / STEP);
    if (!widest.has(i) || widest.get(i)![1] < z) widest.set(i, [x, z]);
  }
  const rows = [...widest.entries()].sort((a, b) => a[0] - b[0]).map(([, p]) => p);
  const pos: number[] = [];
  for (const [x, z] of rows) pos.push(x, c0 + slope * x, -z, x, c0 + slope * x, z);
  const idx: number[] = [];
  // (facing down and out of what's kept: across the slope, below)
  const down = new THREE.Vector3(slope, -1, 0);
  const corner = (i: number) => new THREE.Vector3().fromArray(pos, 3 * i);
  for (let i = 1; i < rows.length; i++) {
    for (const [a, b, c] of [[2 * i - 2, 2 * i - 1, 2 * i], [2 * i - 1, 2 * i + 1, 2 * i]]) {
      const n = corner(b).sub(corner(a)).cross(corner(c).sub(corner(a)));
      idx.push(...(n.dot(down) > 0 ? [a, b, c] : [a, c, b]));
    }
  }
  const face = new THREE.BufferGeometry();
  face.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  face.setIndex(idx);
  face.computeVertexNormals();
  root.add(mesh(face, m));
}
