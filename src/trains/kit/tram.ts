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
    const words = dotMatrix(stock.lettering, { cap: look.cap, maxW: d.w - d.margin, color: look.color });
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
    const words = dotMatrix(stock.lettering, { cap: look.cap, maxW, color: look.color });
    if (!words) return;
    words.position.copy(p);
    uprightOn(words, n);
    b.add(words);
  });
}

