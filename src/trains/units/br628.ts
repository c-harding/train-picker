import * as THREE from 'three';
import { stock } from '../../stock';
import { RAIL_TOP } from '../../railway';
import { bias, bisect, box, mat, mesh, meshFrom } from '../../util';
import type { Car, CarEnds, DoorCar, UnitCar, UnitType } from '../types';
import { lastOfTrain } from '../consist';
import { DARK_GREY, DB_RED } from '../liveries';
import { addHangingCoupling, addSnowplough, COUPLING_Y, dualLampMaterial, fillWindows, HOOK_REACH, lampMaterial, lampOn, roundedPolygon, roundedRect } from '../kit/parts';
import { addDbLogo, addFittedLetters, dotMatrix } from '../kit/lettering';
import { addRoundBuffers } from '../kit/buffers';
import { rankedUnits, unitRun, unitRunningGear, type UnitSpec } from '../kit/units';

/** A height above the rails' top, in the car's frame. */
const yAt = (h: number) => RAIL_TOP + h;

/**
 * The DB class 628 in traffic red: diesel units of one or two cars, each 23.2 m over its
 * buffers (or to the middle of the gangway), its body 22.44 m, on two bogies of its own; 2.85 m
 * wide. Heights above the rails; lengths along a car from the body's front (at a cab) or its end
 * (at a gangway). From the type's side and plan diagram, its published figures, and photos
 * (livery, front).
 */
const C628 = {
  red: DB_RED, grey: 0xa3a8aa, roof: DARK_GREY, pale: 0xdcdedb, doorGrey: 0xcfd2cf, glass: 0x1c2125, rubber: 0x141617, screenFrame: 0xd2d5d2, under: 0x2c2f31,
  /**
   * The section: upright sides (half their width, the body's bottom, where they start to curve in
   * over the top), in to `narrow` (2.5 m wide) at the roof's red edge, then a gentle arc to its top.
   * Between the bogies; at the ends the sides come down lower (see skirt).
   */
  hw: 2.85 / 2, bottom: 0.89, edge: 3.15, narrow: { hw: 1.25, y: 3.59 }, top: 3.82,
  /** The pale band along the sides (bottom, top), on round the front; red above it up to the roof's edge (but for the thin white stripe: see STRIPE); dark grey below, as the roof. */
  white: [1.04, 1.31],
  /**
   * The front: flat across `flatHw` either side (the grey panel, from `greyFrom` up into the roof),
   * its corners curving back round to the sides (radius `cornerR`); below the grey a red band down
   * to the pale band (white, as the sides'), dark grey below that. Its windscreen (glass, its pale rubber frame,
   * its corners' radius), the destination display across the glass's top; the lamps (the lower
   * pair, the one over the middle: middles, radii, their grey rings); the DB logo in the red.
   */
  front: {
    flatHw: 1.25, cornerR: 0.36, greyFrom: 1.69, white: [1.04, 1.31],
    screen: { z: 1.07, y: [2.17, 3.15], frame: 0.05, r: 0.12 }, display: { y: 3.06, h: 0.18, w: 1.8, cap: 0.12 },
    head: { y: 1.43, z: 0.92, r: 0.09, ring: 0.13 }, upper: { y: 1.99, r: 0.07, ring: 0.1 },
    // (as wide as its text needs, up to most of the red between the lamps' rings)
    logo: { y: 1.5, h: 0.2, w: 1.2 },
  },
  /**
   * The front's side profile down its middle: how far behind the body's front it is at each height
   * (from the diagram). The slope below, behind the couplings, straight up to the foremost point,
   * where it meets the windscreen's rake sharply, under the windscreen's panel; round its corners
   * to the sides that edge rounded off instead (`roundLow`, the diagram's side view, in its place).
   */
  roundLow: (() => {
    // (the slope below and the rake joined by a curve, tangent to both, through the corner where they'd meet)
    const lo = (h: number) => 0.21 - (0.21 * (h - 0.89)) / (1.63 - 0.89);
    const rake = (h: number) => (0.51 * (h - 1.63)) / (3.26 - 1.63);
    const [a, c, b]: [number, number][] = [[1.3, lo(1.3)], [1.63, 0], [2.1, rake(2.1)]];
    const pts: [number, number][] = [[0.89, 0.21]];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      const [p, q, r] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
      pts.push([p * a[0] + q * c[0] + r * b[0], p * a[1] + q * c[1] + r * b[1]]);
    }
    return pts;
  })(),
  profile: [[0.89, 0.21], [1.63, 0], [3.26, 0.51], [3.42, 0.64], [3.51, 0.91], [3.59, 1.18], [3.67, 1.47], [3.75, 1.74], [3.82, 2.04]] as [number, number][],
  /** How far the buffers' faces reach ahead of the body's front; their middles across. */
  buffer: { reach: 0.41, z: 0.95 },
  /** The side windows (bottom, top), their usual width and pillars, corners' radius, black rubber border. */
  win: { y: [1.945, 3.0], w: 1.26, pillar: 0.44, r: 0.1, border: 0.03 },
  /**
   * Along a side: the cab's side window (from the body's front: its bottom's front, back; its top's
   * front, and where its front edge bends from upright to leaning back with the windscreen); the
   * single door's middle and width. From a gangway end: where the run of windows ends, and the
   * double door's middle and width (on one side only; on the other a window there, the destination
   * plate under it). The run begins as far from the single door as it ends from the double one.
   */
  cab: { win: [0.59, 1.42], top: 0.78, bend: 2.33 }, door: { c: 2.095, w: 1.05 },
  runEnd: 2.91, dbl: { c: 1.33, w: 1.68 },
  /** The doors: flush, bottom and top, the dark frame round them; their windows (width, bottom, top, corners' radius). */
  doorY: [0.53, 3.08], doorFrame: 0.02, pane: { w: 0.62, y: [1.95, 2.92], r: 0.08 }, dblPane: 0.56,
  /** The side's destination plate (middle's height, width, height). */
  plate: { y: 1.64, w: 0.9, h: 0.17 },
  /**
   * The skirts, the sides coming down at each end to `y` (the doors reach down to it too). At a cab:
   * from under the front's foot sloping down to `y` by `low` behind the body's front, along to
   * `end`, then up at a slant over the end's outer wheel to the body's bottom at `top`; at a
   * gangway end from the end along to `end`, up to `top`. Underneath they're closed up to `under`
   * (clear of the wheels), the body's bottom beyond. All but `low` measured from that wheel's
   * middle (the bogie's outer one, or the single axle). From the diagram.
   */
  skirt: { y: 0.53, cab: { low: 1.45, end: -0.02, top: 0.38, under: -0.43 }, joint: { end: -0.19, top: 0.13, under: -0.44 } },
  /** The bogies: wheelbase; centres behind the body's front, and in from its end at a gangway. */
  wheelbase: 1.9, bogieCab: 3.84, bogieJoint: 3.5,
  /** The bellows between the cars: bottom, top, width (from the diagram's side and plan views). */
  bellows: { y: [1.05, 3.49], w: 1.86 },
  /** The body narrowing over its last metres at a gangway: over how long, by how much at each side. */
  taper: { len: 2.55, by: 0.05 },
  jointGap: 0.7,
};
const HW = C628.hw;
const BUF = C628.buffer.reach;
const FLAT = C628.front.flatHw;
/**
 * The white stripe along the top of the sides: from two thirds of the way down from the top of the
 * doors' frames to the top of the windows' border, up to the frames' top; along the car, no nearer a cab's front than its door.
 */
const STRIPE_TOP = C628.doorY[1] + C628.doorFrame;
const STRIPE = STRIPE_TOP - (2 / 3) * (STRIPE_TOP - (C628.win.y[1] + C628.win.border));

/** The section's right half (z, height), from the body's bottom up over the roof to its top. */
const HALF: [number, number][] = (() => {
  // (the upright part in steps, so the cab's front, which bends along it, is followed closely)
  const pts: [number, number][] = [[HW, C628.bottom], [HW, C628.white[0]], [HW, C628.white[1]], [HW, 1.47], [HW, 1.63]];
  // (closely enough that the front, whose rows are at these heights, follows its profile)
  for (let h = 1.7; h < STRIPE - 0.04; h += 0.1) pts.push([HW, h]);
  pts.push([HW, STRIPE], [HW, STRIPE_TOP], [HW, C628.edge]);
  // (curving in from upright to meet the arc's tangent: a quadratic, its control where they cross)
  const { hw: zN, y: yN } = C628.narrow;
  const R = (zN * zN + (C628.top - yN) ** 2) / (2 * (C628.top - yN));
  const slope = zN / Math.sqrt(R * R - zN * zN);
  const ctrl: [number, number] = [HW, yN - slope * (HW - zN)];
  for (let i = 1; i <= 20; i++) {
    const t = i / 20;
    const a = (1 - t) ** 2;
    const b = 2 * t * (1 - t);
    const c = t * t;
    pts.push([a * HW + b * ctrl[0] + c * zN, a * C628.edge + b * ctrl[1] + c * yN]);
  }
  const yc = C628.top - R;
  const a0 = Math.asin(zN / R);
  for (let i = 1; i <= 24; i++) {
    const a = a0 * (1 - i / 24);
    pts.push([R * Math.sin(a), yc + R * Math.cos(a)]);
  }
  return pts;
})();
/** Where the roof's grey begins on the half section (its index). */
const I_ROOF = HALF.findIndex(([z, y]) => Math.abs(z - C628.narrow.hw) < 1e-9 && Math.abs(y - C628.narrow.y) < 1e-9);

/** The body's half-width at height h (above the rails). */
function hwAtH(h: number): number {
  if (h <= C628.edge) return HW;
  for (let i = 1; i < HALF.length; i++) {
    const [z0, y0] = HALF[i - 1];
    const [z1, y1] = HALF[i];
    if (h <= y1) return z0 + ((z1 - z0) * (h - y0)) / (y1 - y0 || 1);
  }
  return 0;
}
const hwAt = (y: number) => hwAtH(y - RAIL_TOP);

/** How far behind the body's front the front is at height h, down its middle (see C628.profile). */
function profileBack(h: number, z = 0): number {
  const at = (P: [number, number][]) => {
    if (h <= P[0][0]) return P[0][1];
    for (let i = 1; i < P.length; i++) if (h <= P[i][0]) return P[i - 1][1] + ((P[i][1] - P[i - 1][1]) * (h - P[i - 1][0])) / (P[i][0] - P[i - 1][0]);
    return P.at(-1)![1];
  };
  const sharp = at(C628.profile);
  const top = C628.roundLow.at(-1)![0];
  if (h >= top || Math.abs(z) <= FLAT) return sharp;
  // (round the corner, from the flat front's sharp edge to the sides' rounded one)
  const w = hwAtH(h);
  const t = Math.min(1, (Math.abs(z) - FLAT) / Math.max(1e-6, w - FLAT));
  const k = t * t * (3 - 2 * t);
  return sharp + (at(C628.roundLow) - sharp) * k;
}
/** How far further back the front's corner is at |z| across, at height h: flat across the middle, then round to the side. */
function cornerBack(z: number, h: number): number {
  const w = hwAtH(h);
  const d = w - FLAT;
  if (d <= 0 || z <= FLAT) return 0;
  const r = C628.front.cornerR;
  const dd = Math.min(d, r);
  const D = Math.sqrt(r * r - (r - dd) ** 2);
  const zc = w - r;
  return D - Math.sqrt(Math.max(0, r * r - Math.min(r, z - zc) ** 2));
}
/** How far the body has narrowed at each side, `d` in from its end at a gangway. */
const taperAt = (d: number) => (d >= C628.taper.len ? 0 : C628.taper.by * (1 - d / C628.taper.len) ** 2);

/** A flat geometry's triangles split (at their longest sides' middles) until no side is longer than maxLen: unindexed. */
function subdivided(geo: THREE.BufferGeometry, maxLen: number): THREE.BufferGeometry {
  const src = geo.index ? geo.toNonIndexed() : geo;
  const p = src.attributes.position;
  const out: number[] = [];
  const split = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, depth: number) => {
    const [ab, bc, ca] = [a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)];
    const longest = Math.max(ab, bc, ca);
    if (longest <= maxLen || depth > 12) {
      out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      return;
    }
    if (longest === ab) {
      const m = a.clone().lerp(b, 0.5);
      split(a, m, c, depth + 1);
      split(m, b, c, depth + 1);
    } else if (longest === bc) {
      const m = b.clone().lerp(c, 0.5);
      split(a, b, m, depth + 1);
      split(a, m, c, depth + 1);
    } else {
      const m = c.clone().lerp(a, 0.5);
      split(a, b, m, depth + 1);
      split(m, b, c, depth + 1);
    }
  };
  for (let k = 0; k < p.count; k += 3) {
    const v = (i: number) => new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i));
    split(v(k), v(k + 1), v(k + 2), 0);
  }
  const res = new THREE.BufferGeometry();
  res.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return res;
}

/** A grid of points p(i, j) (i up to rows, j up to cols) as a mesh, its faces turned to face `out` from it. */
function gridMesh(rows: number, cols: number, p: (i: number, j: number) => THREE.Vector3, m: THREE.Material, out: (q: THREE.Vector3) => THREE.Vector3, cast = false): THREE.Mesh {
  const pos: number[] = [];
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= rows; i++)
    for (let j = 0; j <= cols; j++) {
      const q = p(i, j);
      pts.push(q);
      pos.push(q.x, q.y, q.z);
    }
  const idx: number[] = [];
  let facing = 0;
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const a = i * (cols + 1) + j;
      const [b, c, d] = [a + cols + 1, a + cols + 2, a + 1];
      idx.push(a, b, c, a, c, d);
      const n = new THREE.Vector3().subVectors(pts[b], pts[a]).cross(new THREE.Vector3().subVectors(pts[d], pts[a]));
      facing += n.dot(out(pts[a]));
    }
  if (facing < 0) for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
  return meshFrom(pos, idx, m, cast);
}

const C628_SPEC: UnitSpec = {
  dim: { bodyBottom: yAt(C628.bottom), eaves: yAt(C628.edge), roofRise: C628.top - C628.edge, nose: BUF + C628.profile.at(-1)![1], jointGap: C628.jointGap, width: 2 * HW },
  cabExtra: 0,
  endBogie: BUF + C628.bogieCab,
};


interface Door { x: number; w: number; dbl: boolean; side: 0 | 1 | -1 }
interface Win { x0: number; x1: number; side: 0 | 1 | -1; plate?: boolean }
/**
 * A car's side: at a cab the single door and the first window, at a gangway the double door on
 * one side (the left, facing the car's own cab: −z with its cab in front) and a window on the
 * other; between, a run of windows. A car with a cab at each end has no double door.
 */
function c628Layout(c: CarEnds): { doors: Door[]; windows: Win[]; run: [number, number] } {
  const doors: Door[] = [];
  const windows: Win[] = [];
  const run: [number, number] = [0, 0];
  const dblSide: 1 | -1 = c.cabFront ? -1 : 1;
  for (const [e, cab] of [[1, c.cabFront], [-1, c.cabRear]] as const) {
    if (cab) {
      const front = c.len / 2 - BUF;
      doors.push({ x: e * (front - C628.door.c), w: C628.door.w, dbl: false, side: 0 });
      // (the run's first window as far from this door as its last is from the double door)
      const gap = C628.runEnd - C628.dbl.c - C628.dbl.w / 2;
      run[e > 0 ? 1 : 0] = e * (front - C628.door.c - C628.door.w / 2 - gap);
    } else {
      const end = c.len / 2 - C628.jointGap / 2;
      const x = e * (end - C628.dbl.c);
      doors.push({ x, w: C628.dbl.w, dbl: true, side: dblSide });
      windows.push({ x0: x - C628.win.w / 2, x1: x + C628.win.w / 2, side: (-dblSide) as 1 | -1, plate: true });
      run[e > 0 ? 1 : 0] = e * (end - C628.runEnd);
    }
  }
  // (too short for a whole window: the gaps from the doors to it closed up, as far as the gap from
  // the cab's door to its side window, until one fits)
  const gapMax = C628.runEnd - C628.dbl.c - C628.dbl.w / 2;
  const gapMin = C628.door.c - C628.door.w / 2 - C628.cab.win[1];
  if (run[1] - run[0] < C628.win.w) {
    const by = Math.min((C628.win.w - (run[1] - run[0])) / 2, gapMax - gapMin);
    run[0] -= by;
    run[1] += by;
  }
  for (const w of fillWindows(run[0], run[1], C628.win.w, C628.win.pillar)) windows.push({ x0: w.x - w.w / 2, x1: w.x + w.w / 2, side: 0 });
  doors.sort((p, q) => p.x - q.x);
  return { doors, windows, run };
}

/** How brightly the destination displays' white is lit from behind (and the plate round the dots with it). */
const BACKLIT = 0.25;
const backlit = (b: number) => mat(0xeceee8, { roughness: 0.5, emissive: 0xeceee8, emissiveIntensity: BACKLIT, ...bias(b) });

/** A 628 car: red, its band pale, grey below and on the roof and the cab's front; light grey flush doors. */
function make628Car(c: UnitCar, index: number): Car {
  const g = new THREE.Group();
  const red = mat(C628.red, { roughness: 0.45 });
  // (the bottom of the sides dark grey, as the roof)
  const grey = mat(C628.roof, { roughness: 0.5 });
  const white = mat(C628.pale, { roughness: 0.5 });
  const dark = mat(C628.under, { roughness: 0.8 });
  const glass = mat(C628.glass, { roughness: 0.12, metalness: 0.4, ...bias(4) });
  const rubber = mat(C628.rubber, { roughness: 0.7, ...bias(3) });
  const doorMat = mat(C628.doorGrey, { roughness: 0.45, ...bias(2) });
  // (the doors' outline drawn behind them: less pulled forward than they are)
  const seam = mat(0x3a3d3f, { roughness: 0.6, ...bias(1) });
  const half = c.len / 2;
  const front = half - BUF;
  const jointEnd = half - C628.jointGap / 2;

  // The body: the section swept along the car, narrowing towards a gangway, at a cab on to the front (see capX)
  /** How far forward the front is at |z| across, height h, at the cab facing e. */
  const capX = (e: number, z: number, h: number) => e * (front - profileBack(h, z) - cornerBack(Math.abs(z), h));
  /** The car's half-width scale at x (the narrowing at a gangway). */
  const scaleAt = (x: number) => {
    let s = 1;
    if (!c.cabFront) s -= taperAt(jointEnd - x) / HW;
    if (!c.cabRear) s -= taperAt(x + jointEnd) / HW;
    return s;
  };
  const stations = (() => {
    const ds = [0, 0.1, 0.25, 0.45, 0.7, 1.0, 1.4, 1.9, C628.taper.len];
    const xs = new Set<number>([0]);
    if (!c.cabFront) for (const d of ds) xs.add(jointEnd - d);
    if (!c.cabRear) for (const d of ds) xs.add(-jointEnd + d);
    return [...xs].sort((p, q) => p - q);
  })();
  /** The section's full outline (z, h), from the right side's bottom over the roof to the left's. */
  const outline: [number, number][] = [...HALF, ...HALF.slice(0, -1).reverse().map(([z, h]): [number, number] => [-z, h])];
  const nH = HALF.length;
  /** The section's points j0 to j1 swept along the car (between lo and hi only, if given). */
  const sweep = (j0: number, j1: number, m: THREE.Material, lo = -Infinity, hi = Infinity) => {
    // (each point's run from the rear end to the front: a cab's per point, see capX)
    const xsFor = (z: number, h: number) => {
      const a = Math.max(lo, c.cabRear ? capX(-1, z, h) : -jointEnd);
      const b = Math.min(hi, c.cabFront ? capX(1, z, h) : jointEnd);
      return [a, ...stations.filter((x) => x > a + 1e-6 && x < b - 1e-6), b];
    };
    // (a fixed count of stations per point, the interior ones shared, so the grid's columns line up)
    const cols = j1 - j0;
    const rows = stations.length + 1;
    g.add(
      gridMesh(rows, cols, (i, j) => {
        const [z, h] = outline[j0 + j];
        const xs = xsFor(z, h);
        // (fewer stations at this point than the grid has: the last repeated)
        const x = xs[Math.min(i, xs.length - 1)];
        return new THREE.Vector3(x, yAt(h), z * scaleAt(x));
      }, m, (q) => new THREE.Vector3(0, q.y - yAt(2.4), q.z), true),
    );
  };
  const iW0 = 1;
  const iW1 = 2;
  sweep(0, iW0, grey);
  sweep(iW0, iW1, white);
  // (the white stripe, between the cabs' doors' fronts; red beyond them, and above it)
  const iS = HALF.findIndex(([, h]) => Math.abs(h - STRIPE) < 1e-9);
  const iT = HALF.findIndex(([, h]) => Math.abs(h - STRIPE_TOP) < 1e-9);
  const [jS, jT, jR] = [2 * (nH - 1) - iS, 2 * (nH - 1) - iT, 2 * (nH - 1) - I_ROOF];
  sweep(iW1, iS, red);
  sweep(jS, 2 * (nH - 1) - iW1, red);
  sweep(iT, I_ROOF, red);
  sweep(jR, jT, red);
  // (running on behind the doors, so it fills their rounded top corners where it meets them; at a
  // cab's door it ends where the door's front top corner starts rounding, red on from there)
  const stripeEnd = front - (C628.door.c - C628.door.w / 2) - C628.win.r;
  const [sLo, sHi] = [c.cabRear ? -stripeEnd : -Infinity, c.cabFront ? stripeEnd : Infinity];
  for (const [a, b] of [[iS, iT], [jT, jS]]) {
    sweep(a, b, white, sLo, sHi);
    if (c.cabFront) sweep(a, b, red, sHi);
    if (c.cabRear) sweep(a, b, red, -Infinity, sLo);
  }
  // (the roof dark grey, as the front's panel)
  sweep(I_ROOF, jR, mat(C628.roof, { roughness: 0.5 }));
  sweep(2 * (nH - 1) - iW1, 2 * (nH - 1) - iW0, white);
  sweep(2 * (nH - 1) - iW0, 2 * (nH - 1), grey);
  // The skirts at the ends (see C628.skirt), and the underside closed between them
  const unders = [-jointEnd, jointEnd];
  for (const [cab, e] of [[c.cabFront, 1], [c.cabRear, -1]] as const) unders[e > 0 ? 1 : 0] = e * addSkirt(e, cab);
  g.add(box(unders[1] - unders[0], 0.02, 2 * HW - 0.04, dark, (unders[0] + unders[1]) / 2, yAt(C628.bottom) + 0.01, 0));

  /**
   * The skirt at the end facing e (a cab's or a gangway's): its sides (round the front's corners at
   * a cab), its underside up to clear of the bogie's wheels, closed there, and at a gangway its end.
   * Returns how far from the middle its underside reaches in.
   */
  function addSkirt(e: number, cab: boolean): number {
    const K = C628.skirt;
    const B = C628.bottom;
    const ref = cab ? front : jointEnd;
    /** The end's outer wheel's middle, from the body's front (or end). */
    const w = c628OuterWheel(c, e > 0) - (half - ref);
    const X = (d: number) => e * (ref - d);
    const pb = profileBack(B);
    const D = cornerBack(HW, B);
    const lerp = (d: number, d0: number, d1: number, y0: number, y1: number) => y0 + ((y1 - y0) * (d - d0)) / (d1 - d0);
    /** The skirt's bottom d from the end. */
    const bottomAt = (d: number) => {
      if (cab) {
        if (d < K.cab.low) return lerp(d, pb, K.cab.low, B, K.y);
        if (d < w + K.cab.end) return K.y;
        return lerp(Math.min(d, w + K.cab.top), w + K.cab.end, w + K.cab.top, K.y, B);
      }
      if (d < w + K.joint.end) return K.y;
      return lerp(Math.min(d, w + K.joint.top), w + K.joint.end, w + K.joint.top, K.y, B);
    };
    /** Its half-width d from the end: round the front's corner at a cab, narrowing to a gangway. */
    const hwAtD = (d: number) => {
      const x = X(d);
      if (!cab || d >= pb + D) return HW * scaleAt(x);
      return bisect(FLAT, HW, (z) => cornerBack(z, B) <= d - pb)[0];
    };
    const [top, under] = cab ? [w + K.cab.top, w + K.cab.under] : [w + K.joint.top, w + K.joint.under];
    const start = cab ? pb : 0;
    const ds = new Set<number>([top, under, w + (cab ? K.cab.end : K.joint.end)]);
    if (cab) {
      for (let k = 0; k <= 12; k++) ds.add(pb + D * (1 - Math.cos((Math.PI / 2) * (k / 12))));
      ds.add(K.cab.low);
    } else for (const d of [0, 0.1, 0.25, 0.45, 0.7, 1.0, 1.4, 1.9]) ds.add(d);
    const all = [...ds].filter((d) => d >= start - 1e-9 && d <= top + 1e-9).sort((p, q) => p - q);
    // (the bottom of the sides dark grey, as the roof)
  const grey = mat(C628.roof, { roughness: 0.5 });
    // (its sides)
    for (const side of [1, -1]) {
      g.add(gridMesh(all.length - 1, 1, (i, j) => new THREE.Vector3(X(all[i]), yAt(j ? B : bottomAt(all[i])), side * hwAtD(all[i])), grey, () => new THREE.Vector3(0, 0, side), true));
    }
    // (its underside, as far as clear of the wheels, and closed there)
    const us = all.filter((d) => d <= under + 1e-9);
    g.add(gridMesh(us.length - 1, 1, (i, j) => new THREE.Vector3(X(us[i]), yAt(bottomAt(us[i])), (j ? 1 : -1) * hwAtD(us[i])), grey, () => new THREE.Vector3(0, -1, 0)));
    const wall = (d: number, facing: number) => {
      const [hw, y0] = [hwAtD(d), bottomAt(d)];
      g.add(gridMesh(1, 1, (i, j) => new THREE.Vector3(X(d), yAt(i ? B : y0), (j ? 1 : -1) * hw), grey, () => new THREE.Vector3(facing, 0, 0)));
    };
    wall(under, -e);
    if (!cab) wall(0, e);
    return ref - under;
  }

  // The ends at the gangways: closed, in the sides' bands (the stripe too); concertina bellows between the cars (the units' usual)
  const roofMat = mat(C628.roof, { roughness: 0.5 });
  const endBands: [number, number, THREE.Material][] = [
    [C628.bottom, C628.white[0], grey],
    [C628.white[0], C628.white[1], white],
    [C628.white[1], STRIPE, red],
    [STRIPE, STRIPE_TOP, white],
    [STRIPE_TOP, C628.narrow.y, red],
    [C628.narrow.y, C628.top, roofMat],
  ];
  for (const [cab, e] of [[c.cabFront, 1], [c.cabRear, -1]] as const) {
    if (cab) continue;
    const s = scaleAt(e * jointEnd);
    for (const [h0, h1, m] of endBands) {
      // (the section between h0 and h1: up its right side, back down its left)
      const hs = [h0, ...HALF.map(([, h]) => h).filter((h) => h > h0 + 1e-6 && h < h1 - 1e-6), h1];
      const right = hs.map((h) => new THREE.Vector2(hwAtH(h) * s, yAt(h)));
      const left = [...right].reverse().map((v) => new THREE.Vector2(-v.x, v.y));
      const geo = new THREE.ShapeGeometry(new THREE.Shape([...right, ...left])).rotateY(e > 0 ? Math.PI / 2 : -Math.PI / 2);
      g.add(mesh(geo, m, e * jointEnd, 0, 0));
    }
  }

  // The sides' doors and windows: flat pieces on the sides (narrowing with the body near a gangway)
  /** A shape drawn in (x along the car, height) laid on a side, standing `out` off it. */
  const onSide = (shape: THREE.Shape, m: THREE.Material, side: number, out: number) => {
    // (in small triangles, so it follows the body narrowing towards a gangway rather than cutting under it)
    const geo = subdivided(new THREE.ShapeGeometry(shape, 6), 0.2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      p.setXYZ(i, x, p.getY(i), side * (HW * scaleAt(x) + out));
    }
    if (side < 0)
      for (let k = 0; k < p.count; k += 3) {
        const [x, y, z] = [p.getX(k + 1), p.getY(k + 1), p.getZ(k + 1)];
        p.setXYZ(k + 1, p.getX(k + 2), p.getY(k + 2), p.getZ(k + 2));
        p.setXYZ(k + 2, x, y, z);
      }
    geo.computeVertexNormals();
    const mm = mesh(geo, m);
    mm.castShadow = false;
    g.add(mm);
  };
  const rect = (x0: number, x1: number, h0: number, h1: number, r = 0) => {
    const s = new THREE.Shape();
    if (r > 0) {
      roundedRect(x1 - x0, h1 - h0, r, s);
      const pts = s.getPoints(6).map((v) => new THREE.Vector2(v.x + (x0 + x1) / 2, v.y + yAt((h0 + h1) / 2)));
      return new THREE.Shape(pts);
    }
    s.moveTo(x0, yAt(h0)).lineTo(x1, yAt(h0)).lineTo(x1, yAt(h1)).lineTo(x0, yAt(h1)).closePath();
    return s;
  };
  /** A rectangle (x along the car, heights) with only its top corners rounded, r. */
  const roundedTop = (x0: number, x1: number, h0: number, h1: number, r: number) => {
    const [y0, y1] = [yAt(h0), yAt(h1)];
    const s = new THREE.Shape();
    s.moveTo(x0, y0).lineTo(x1, y0).lineTo(x1, y1 - r);
    s.quadraticCurveTo(x1, y1, x1 - r, y1);
    s.lineTo(x0 + r, y1);
    s.quadraticCurveTo(x0, y1, x0, y1 - r);
    s.closePath();
    return s;
  };
  const L = c628Layout(c);
  const W = C628.win;
  const B = W.border;
  for (const side of [1, -1] as const) {
    for (const w of L.windows) {
      if (w.side && w.side !== side) continue;
      onSide(rect(w.x0 - B, w.x1 + B, W.y[0] - B, W.y[1] + B, W.r + B), rubber, side, 0.004);
      onSide(rect(w.x0, w.x1, W.y[0], W.y[1], W.r), glass, side, 0.006);
      if (w.plate) {
        const P = C628.plate;
        const xm = (w.x0 + w.x1) / 2;
        // (a pill: its black border, white all across inside it, the text on the white)
        const b = 0.02;
        onSide(rect(xm - P.w / 2 - b, xm + P.w / 2 + b, P.y - P.h / 2 - b, P.y + P.h / 2 + b, P.h / 2 + b), rubber, side, 0.004);
        onSide(rect(xm - P.w / 2, xm + P.w / 2, P.y - P.h / 2, P.y + P.h / 2, P.h / 2), backlit(4), side, 0.006);
        // (its dots out to where the pill's rounded ends close in on them)
        const sign = dotMatrix(stock.lettering, { cap: 0.08, maxW: P.w - 0.06, fill: P.w - 0.06, color: 0x111111, bg: 0xeceee8, off: 0xe2e4de, glow: BACKLIT, bold: 0.92 });
        if (sign) {
          // (turned with the side where it narrows towards the gangway, so it doesn't sink into it)
          const slope = (HW * (scaleAt(xm + 0.01) - scaleAt(xm - 0.01))) / 0.02;
          sign.rotation.y = side > 0 ? -Math.atan(slope) : Math.PI + Math.atan(slope);
          sign.position.set(xm, yAt(P.y), side * (HW * scaleAt(xm) + 0.007));
          g.add(sign);
        }
      }
    }
    for (const d of L.doors) {
      if (d.side && d.side !== side) continue;
      const [x0, x1] = [d.x - d.w / 2, d.x + d.w / 2];
      const [y0, y1] = C628.doorY;
      const fr = C628.doorFrame;
      // (its top corners rounded as the windows' are, its frame's round them)
      onSide(roundedTop(x0 - fr, x1 + fr, y0, y1 + fr, W.r + fr), seam, side, 0.002);
      onSide(roundedTop(x0, x1, y0, y1, W.r), doorMat, side, 0.004);
      const P = C628.pane;
      const panes = d.dbl ? [d.x - d.w / 4, d.x + d.w / 4] : [d.x];
      const pw = d.dbl ? C628.dblPane : P.w;
      if (d.dbl) onSide(rect(d.x - 0.01, d.x + 0.01, y0, y1), mat(0x3a3d3f, { roughness: 0.6, ...bias(3) }), side, 0.005);
      for (const xm of panes) {
        onSide(rect(xm - pw / 2 - B, xm + pw / 2 + B, P.y[0] - B, P.y[1] + B, P.r + B), rubber, side, 0.006);
        onSide(rect(xm - pw / 2, xm + pw / 2, P.y[0], P.y[1], P.r), glass, side, 0.008);
      }
    }
    // The cab's side window: its front edge upright, then leaning back with the windscreen
    for (const [cab, e] of [[c.cabFront, 1], [c.cabRear, -1]] as const) {
      if (!cab) continue;
      const K = C628.cab;
      const X = (d: number) => e * (front - d);
      // (its corners rounded as the saloon windows' are)
      const poly = (inset: number) =>
        roundedPolygon(
          [
            new THREE.Vector2(X(K.win[0] + inset), yAt(W.y[0] + inset)),
            new THREE.Vector2(X(K.win[1] - inset), yAt(W.y[0] + inset)),
            new THREE.Vector2(X(K.win[1] - inset), yAt(W.y[1] - inset)),
            new THREE.Vector2(X(K.top + inset), yAt(W.y[1] - inset)),
            new THREE.Vector2(X(K.win[0] + inset), yAt(K.bend)),
          ],
          W.r - inset,
        );
      onSide(poly(-B), rubber, side, 0.004);
      onSide(poly(0), glass, side, 0.006);
    }
  }
  // The lettering under the run of windows, in white
  const textMid = yAt(1.62);
  addFittedLetters(g, L.run[0] + 2, L.run[1] - 2, { cap: 0.26, minCap: 0.14, tracking: 0.12, mid: textMid, z: HW + 0.008, m: mat(0xffffff, { roughness: 0.5 }) });

  // The underframe: the engine, tanks and boxes between the bogies (or axles)
  const inner = (front: boolean) => half - c628Inset(c, front) - (c628Single(c) ? 0 : C628.wheelbase / 2) - 0.6;
  const [u0, u1] = [-inner(false), inner(true)];
  if (u1 - u0 > 0.5) g.add(box(u1 - u0, 0.45, 2.1, dark, (u0 + u1) / 2, yAt(C628.bottom - 0.225), 0));

  for (const [cab, e] of [[c.cabFront, 1], [c.cabRear, -1]] as const) if (cab) build628Front(g, c, e, e > 0 ? index === 0 : false, e < 0 ? lastOfTrain(index) : false);
  const car = unitRunningGear(g, c, dark);
  // The buffers at the cabs
  const bufMat = mat(0x2a2d30, { roughness: 0.6, metalness: 0.3 });
  for (const [cab, e] of [[c.cabFront, 1], [c.cabRear, -1]] as const) {
    if (!cab) continue;
    // (the plungers from as far back as the front is anywhere round them, so none of them stands off it where it slopes back)
    const housing = (z: number) => {
      const r = 0.103;
      let x = capX(e, z, COUPLING_Y - RAIL_TOP);
      for (let k = 0; k <= 16; k++) {
        const a = (k / 16) * 2 * Math.PI;
        const xa = capX(e, z + r * Math.cos(a), COUPLING_Y - RAIL_TOP + r * Math.sin(a));
        if (e * xa < e * x) x = xa;
      }
      return x;
    };
    const bs = addRoundBuffers(g, e, housing, e * half, bufMat, C628.buffer.z);
    if (e > 0) car.buffers = bs;
    else car.rearBuffers = bs;
  }
  return car;
}

/** The front of the cab facing e: its surface in bands, the windscreen, display, lamps, logo, coupling. */
function build628Front(g: THREE.Group, c: UnitCar, e: number, frontOfTrain: boolean, rearOfTrain: boolean): void {
  const F = C628.front;
  const half = c.len / 2;
  const front = half - BUF;
  const P = (z: number, h: number) => new THREE.Vector3(e * (front - profileBack(h, z) - cornerBack(Math.abs(z), h)), yAt(h), z);
  /** The surface's outward normal at (z, h). */
  const normal = (z: number, h: number) => {
    const d = 1e-3;
    const dz = P(z + d, h).sub(P(z - d, h));
    const dh = P(z, h + d).sub(P(z, h - d));
    const n = new THREE.Vector3().crossVectors(dh, dz).normalize();
    return n.x * e < 0 ? n.negate() : n;
  };
  const at = (z: number, h: number, out = 0) => P(z, h).addScaledVector(normal(z, h), out);
  const outward = (q: THREE.Vector3) => new THREE.Vector3(e, 0, q.z * 0.5);
  const red = mat(C628.red, { roughness: 0.45 });
  // (the bottom of the sides dark grey, as the roof)
  const grey = mat(C628.roof, { roughness: 0.5 });
  const white = mat(C628.pale, { roughness: 0.5 });

  // The surface: flat across the middle (its bands: grey low down, the pale band, red, the grey
  // panel up into the roof), its corners round to the sides in the sides' bands
  // (its rows at the section's heights, so its edges meet the corners' and the roof's exactly)
  const flat = (h0: number, h1: number, m: THREE.Material) => {
    const hs = [h0, ...HALF.map(([, h]) => h).filter((h) => h > h0 + 1e-6 && h < h1 - 1e-6), h1];
    const COLS = 16;
    g.add(gridMesh(hs.length - 1, COLS, (i, j) => {
      const w = Math.min(FLAT, hwAtH(hs[i]));
      return P(-w + (2 * w * j) / COLS, hs[i]);
    }, m, outward));
  };
  flat(C628.bottom, F.white[0], grey);
  flat(F.white[0], F.white[1], white);
  // (the red up past the grey panel's bottom by its corners' radius: the panel's bottom drawn on it, below)
  const panelR = C628.win.r;
  const roofMat = mat(C628.roof, { roughness: 0.5 });
  flat(F.white[1], F.greyFrom + panelR, red);
  flat(F.greyFrom + panelR, C628.top, roofMat);
  /**
   * A corner's piece from h0(u) to h1(u), u from the flat front (0) round to the side (1); its rows
   * at the section's heights (where the side's end is drawn to), or evenly spaced if it has none.
   */
  const corner = (s: number, h0: (u: number) => number, h1: (u: number) => number, m: THREE.Material, rows: number) => {
    const COLS = 10;
    const [a, b] = [h0(1), h1(1)];
    const at = HALF.map(([, h]) => h).filter((h) => h > a + 1e-6 && h < b - 1e-6);
    const fs = at.length ? [0, ...at.map((h) => (h - a) / (b - a)), 1] : Array.from({ length: rows + 1 }, (_, i) => i / rows);
    g.add(gridMesh(fs.length - 1, COLS, (i, j) => {
      const u = j / COLS;
      const h = h0(u) + (h1(u) - h0(u)) * fs[i];
      const w = hwAtH(h);
      return P(s * (FLAT + (Math.max(FLAT, w) - FLAT) * u), h);
    }, m, outward));
  };
  for (const s of [-1, 1]) {
    // (the pale band's bottom from the front's down to the sides')
    corner(s, () => C628.bottom, () => C628.white[0], grey, 3);
    corner(s, () => C628.white[0], () => C628.white[1], white, 1);
    corner(s, () => C628.white[1], () => C628.narrow.y, red, 24);
  }

  /** A shape drawn in (across, height) laid on the front, `out` off it. */
  const onFront = (shape: THREE.Shape, m: THREE.Material, out: number) => {
    const geo = new THREE.ShapeGeometry(shape, 8);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const q = at(p.getX(i), p.getY(i), out);
      p.setXYZ(i, q.x, q.y, q.z);
    }
    // (drawn across and up, it faces −x: turned round at the front)
    if (e > 0) {
      const ix = geo.index!;
      for (let k = 0; k < ix.count; k += 3) {
        const t = ix.getX(k + 1);
        ix.setX(k + 1, ix.getX(k + 2));
        ix.setX(k + 2, t);
      }
    }
    geo.computeVertexNormals();
    const mm = mesh(geo, m);
    mm.castShadow = false;
    g.add(mm);
  };
  /** A rounded rectangle (across, height) as a shape: half-width z, from h0 to h1, corners r. */
  const rounded = (z: number, h0: number, h1: number, r: number) => {
    const s = new THREE.Shape();
    roundedRect(2 * z, h1 - h0, r, s);
    return new THREE.Shape(s.getPoints(8).map((v) => new THREE.Vector2(v.x, v.y + (h0 + h1) / 2)));
  };
  // The grey panel's bottom, its corners rounded as the windows' are
  {
    const [z, h0, h1, r] = [FLAT, F.greyFrom, F.greyFrom + panelR, panelR];
    const s = new THREE.Shape();
    s.moveTo(-z + r, h0).lineTo(z - r, h0);
    s.quadraticCurveTo(z, h0, z, h0 + r);
    s.lineTo(z, h1).lineTo(-z, h1).lineTo(-z, h0 + r);
    s.quadraticCurveTo(-z, h0, -z + r, h0);
    onFront(s, mat(C628.roof, { roughness: 0.5, ...bias(1) }), 0.002);
  }
  // The windscreen: its pale rubber frame, the glass, the destination display across its top
  const S = F.screen;
  onFront(rounded(S.z + S.frame, S.y[0] - S.frame, S.y[1] + S.frame, S.r + S.frame), mat(C628.screenFrame, { roughness: 0.6, ...bias(2) }), 0.004);
  onFront(rounded(S.z, S.y[0], S.y[1], S.r), mat(C628.glass, { roughness: 0.08, metalness: 0.5, ...bias(4) }), 0.007);
  const D = F.display;
  // (the display's white across the whole top of the windscreen, its corners rounded with it; the text on it)
  {
    const [z, h0, h1, r] = [S.z, D.y - D.h / 2, S.y[1], S.r];
    const band = new THREE.Shape();
    band.moveTo(-z, h0).lineTo(z, h0).lineTo(z, h1 - r);
    band.quadraticCurveTo(z, h1, z - r, h1);
    band.lineTo(-z + r, h1);
    band.quadraticCurveTo(-z, h1, -z, h1 - r);
    band.closePath();
    onFront(band, backlit(6), 0.008);
  }
  // (its dots across the band, out to where its rounded top corners close in on them)
  const sign = dotMatrix(stock.lettering, { cap: D.cap, maxW: D.w, fill: 2 * (S.z - 0.06), color: 0x111111, bg: 0xeceee8, off: 0xe2e4de, glow: BACKLIT, bold: 0.92 });
  if (sign) {
    const n = normal(0, D.y);
    const up = P(0, D.y + 0.01).sub(P(0, D.y - 0.01)).normalize();
    const right = new THREE.Vector3().crossVectors(up, n);
    sign.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, n));
    sign.position.copy(at(0, D.y, 0.009));
    g.add(sign);
  }
  // The lamps: the lower pair (headlights, or tail lamps at the back), the one over the middle; grey rings round them
  const ring = mat(0x8d9294, { roughness: 0.4, metalness: 0.3, ...bias(2) });
  const disc = (z: number, h: number, r: number) => new THREE.Shape(new THREE.Path().absarc(z, h, r, 0, Math.PI * 2, false).getPoints(24));
  for (const z of [-F.head.z, F.head.z]) {
    onFront(disc(z, F.head.y, F.head.ring), ring, 0.006);
    lampOn(g, at(z, F.head.y), normal(z, F.head.y), F.head.r, dualLampMaterial(frontOfTrain, rearOfTrain));
  }
  onFront(disc(0, F.upper.y, F.upper.ring), ring, 0.006);
  lampOn(g, at(0, F.upper.y), normal(0, F.upper.y), F.upper.r, lampMaterial('white', frontOfTrain));
  // The DB logo in the red
  // (reversed: white, the red showing through)
  addDbLogo(g, at(0, F.logo.y, 0.008), normal(0, F.logo.y), F.logo.h, F.logo.w, true);
  // The draw hook and its coupling hanging down, a dark block behind it, the snowplough below
  const hookY = COUPLING_Y;
  const face = P(0, hookY - RAIL_TOP).x;
  const tipX = e * (half - HOOK_REACH);
  const hookLen = Math.abs(tipX - face);
  g.add(box(hookLen, 0.12, 0.16, mat(0x2a2d31, { metalness: 0.4, roughness: 0.6 }), (tipX + face) / 2, hookY, 0));
  if (frontOfTrain || rearOfTrain) addHangingCoupling(g, tipX, e);
  else {
    // Coupled to the next unit, buffer to buffer: the screw coupling out level from the hook to where
    // the buffers meet, the other unit's from its hook to the same place; the turnbuckle across the
    // join (the unit ahead's)
    const iron = mat(0x2a2d31, { metalness: 0.4, roughness: 0.6 });
    const meet = e * half;
    for (const dz of [-0.072, 0.072]) g.add(box(Math.abs(meet - tipX), 0.051, 0.041, iron, (meet + tipX) / 2, hookY, dz));
    if (e < 0) g.add(mesh(new THREE.CylinderGeometry(0.057, 0.057, 0.164, 12).rotateZ(Math.PI / 2), iron, meet, hookY, 0));
  }
  g.add(box(0.12, 0.36, 0.9, mat(0x1d1f21, { roughness: 0.8 }), face + e * 0.03, hookY, 0));
  // The snowplough, under the skirt's slope
  addSnowplough(g, e * (front - 0.45), e, yAt(0.72), 1.9, mat(0x2a2e31, { roughness: 0.8 }));
}

/** A bogie's centre in from the car's end: behind the cab's front, or in from the gangway end. */
function c628BogieIn(c: CarEnds, front: boolean): number {
  return (front ? c.cabFront : c.cabRear) ? BUF + C628.bogieCab : C628.jointGap / 2 + C628.bogieJoint;
}
/** Whether a car is too short for its bogies (closer than their wheelbase and a bit): then a single axle at each end instead. */
function c628Single(c: CarEnds): boolean {
  return c.len - c628BogieIn(c, true) - c628BogieIn(c, false) < C628.wheelbase + 1.4;
}
/** An end's outer wheel's middle, in from the car's end: the bogie's outer axle's, where the single axle stands too. */
function c628OuterWheel(c: CarEnds, front: boolean): number {
  return c628BogieIn(c, front) - C628.wheelbase / 2;
}
/** A bogie's (or single axle's) centre in from the car's end. */
function c628Inset(c: CarEnds, front: boolean): number {
  return c628Single(c) ? c628OuterWheel(c, front) : c628BogieIn(c, front);
}

const c628Doors = (c: DoorCar, side: 0 | 1 | -1) =>
  c628Layout(c)
    .doors.filter((d) => !side || !d.side || d.side === side)
    .map((d) => d.x);

export const BR_628: UnitType = {
  // (the cab's side window's middle, behind the buffers' faces)
  driverWindow: () => BUF + (C628.cab.win[0] + C628.cab.win[1]) / 2,
  powerSupply: null,
  nose: { body: () => C628.red },
  spec: C628_SPEC,
  cabBody: () => 0,
  // (units of two cars, or one: as many twos as make the train, one car left over)
  form: unitRun((n) => rankedUnits(n, { 2: 0, 1: 1 })),
  build: make628Car,
  ownBogies: true,
  endWheelbase: C628.wheelbase,
  inset: c628Inset,
  single: c628Single,
  plainAxles: true,
  halfWidth: hwAt,
  // (the bellows as the diagram's: their sides in from the body's, so as wide as it shows low down, coming in with it at the top)
  joint: () => [yAt(C628.bellows.y[0]), yAt(C628.bellows.y[1])],
  jointInset: HW - C628.bellows.w / 2,
  // (buffer to buffer between units)
  unitGap: 0,
  doors: (c) => c628Doors(c, 0),
  doorsOn: (c, side) => c628Doors(c, side),
};
