import * as THREE from 'three';
import { letterFont, letterGeometry } from '../../wallLetters';
import { box, mat, mesh } from '../../util';
import { RAIL_TOP } from '../../railway';
import { stock } from '../../stock';
import type { Car, CarEnds, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { LU_BLUE } from '../liveries';
import { curveRoofEnd, dualLampMaterial, lampOn } from '../kit/parts';
import { addDbLogo } from '../kit/lettering';
import { bogieInset, EMU_SPECS, rankedUnits, UNIT_WHEEL_R, unitBody, unitRun, unitRunningGear } from '../kit/units';
import { buildNose, type NoseCtx, type NoseFrame, noseRound, type NoseType, uprightOn } from '../kit/nose';

/**
 * London Underground's 1973 tube stock (Piccadilly line), in the corporate livery it carries
 * since refurbishment: white, red doors and cab fronts, a blue skirt. Its body is the tube's
 * section (EMU_SPECS.tube73): upright sides to the shoulders, one arc over the top (ARCH); its
 * doors and windows rise up into that arc. Heights above the rails.
 */
const T = {
  white: 0xf1f1ed, red: 0xd6261e, blue: LU_BLUE, roof: 0x5c6167, black: 0x16181b, under: 0x34383d, glass: 0x1d242b,
  /** The blue skirt's top (from the body's bottom); the black panel under the cab front, how deep. */
  skirtTop: 1.04, frontSkirt: 0.2,
  /**
   * A car end's bow in plan (every end alike, the cabs' too): flat across its middle, set back
   * towards its corners, as [back from the middle, half-width], out to where it starts rounding into
   * the side (see END_PLAN).
   */
  endBow: [[0, 0.3], [0.033, 0.549], [0.073, 0.815], [0.11, 1.082], [0.15, 1.215]] as [number, number][],
  /** How far the black skirt under the body (along its whole length) is set back from a cab's face and the sides. */
  skirtIn: 0.12,
  /** The floor (the doors' bottoms: tube stock's standard, about 0.70 m) and the doors' tops; the side windows (bottom, top) and the door leaves' windows. */
  floor: 0.7, doorTop: 2.59, win: [1.54, 2.16], doorPane: [1.54, 2.47],
  /** The black strip above each side window (the vents): bottom, top. */
  vent: [2.22, 2.3],
  /** The windows' corners' radius (their surrounds'; the glass inside them the same, less the surround). */
  winR: 0.1,
  /** The side logo's height, and its widest. */
  logo: [0.3, 1.2],
  /** How far each door is set back into the body, in a niche. */
  doorIndent: 0.03,
  /** The step along each door's bottom: how far it sticks out, and how thick. */
  step: [0.08, 0.03],
  /** Door widths over their frames: double, single (the openings 1.37 m and 0.685 m); the cab's door. */
  double: 1.52, single: 0.76, cabDoor: 0.63,
  /**
   * Along a car's body from a gangway end (at its real length; the windows take up any other): the
   * single door's margin and the gap after it; at a cab end, the cab door's margin and the gap after
   * it; the pillar between a pair of windows; the gaps either side of a double door, towards the
   * car's end and towards its middle.
   */
  gangway: [0.66, 0.25], cab: [0.457, 0.38], pillar: 0.27, gapOut: 0.47, gapIn: 0.33,
  /** The windows' width at the real length (the layout keeps them nearest it, choosing how many double doors). */
  realWindow: 1.481,
  /** Bogie centres in from a car's end at a gangway (halfway across the 232 mm to the next), 11.124 m apart on a 17.676 m body (a cab's: EMU_SPECS.tube73.endBogie), and their wheelbase. */
  bogieIn: (17.676 + 0.232 - 11.124) / 2, wheelbase: 1.9,
  /** A car's plain end (no gangway between cars): its door (width, top) and the door's window (width, bottom, top). */
  endDoor: [0.54, 2.58], endPane: [0.39, 1.66, 2.49],
  /** The cab front: the windscreens (from u, to u; bottom; their top: see screenTopAt), the emergency door (half-width u, top), the destination box (half-width u, bottom, top), the marker lamps (u, height) and the headlamps (u, height). */
  screen: [0.3, 1, 1.74],
  /** The windscreens' top in the front's middle, as a fraction of the roof's rise above the shoulders. */
  screenTopMid: 0.5,
  /** How far the windscreens wrap round onto the flat sides, past the front's corners (see screenBack). */
  screenPast: 0.12,
  /** The cab front's windows' corners' radius (the door's and the windscreens' beside it), and the windscreens' top back corners' on the sides. */
  screenR: 0.05, sideScreenR: 0.03,
  /** The grey band round the windscreens: its colour, how far below and above them it reaches (its bottom 1.41 m up), its back corners' radius on the sides (it runs on past the windscreens there as far as it's deep above them); the door's window's inset from its handles (as u). */
  grey: 0x63676c, greyBelow: 1.74 - 1.41, greyAbove: 0.04, greyR: 0.1, doorPaneIn: 0.06, door: [0.215, 2.54], dest: [0.3, 2.57, 2.73], marker: [0.43, 2.67], head: [0.62, 1.29],
};
const y = (h: number) => RAIL_TOP + h;
/** How far back from the front's face the windscreens wrap round along the sides: past its rounded corners onto the flat sides. */
const screenBack = () => noseRound() + T.screenPast;

/**
 * The windscreens' top edge, front and sides as one line, at d metres round the body from the
 * front's middle (across the front, then back along the side): falling from screenTopMid there
 * as d², to the shoulders' height at the back of the side windscreen (screenBack along the side).
 */
function screenTopAt(d: number): number {
  const D = consist.dim;
  const mid = D.eaves + T.screenTopMid * D.roofRise;
  const end = D.width / 2 + screenBack();
  return mid - (mid - D.eaves) * Math.min(1, (d / end) ** 2);
}

/**
 * The roof's arch from the shoulders (heights from them): each side a quarter-ish circle of radius
 * SHOULDER_R rising straight on from the upright side, meeting a flatter crown over the top, each
 * curve running smoothly into the next. The crown's radius is what reaches the roof's height.
 */
const SHOULDER_R = 0.5;
function arch() {
  const { width, roofRise: rise } = EMU_SPECS.tube73.dim;
  const [hw, rs] = [width / 2, SHOULDER_R];
  const crown = ((hw - rs) ** 2 + rise * rise - rs * rs) / (2 * (rise - rs));
  // (where they meet: on the line through both centres, the shoulder's at the shoulders' height)
  const zMeet = ((hw - rs) * crown) / (crown - rs);
  const hMeet = Math.sqrt(Math.max(0, rs * rs - (zMeet - (hw - rs)) ** 2));
  return { hw, rs, rise, crown, zMeet, hMeet };
}
/** The roof in section (height over its rise, u across from −1 to 1). */
const ARCH = (u: number) => {
  const { hw, rs, rise, crown, zMeet } = arch();
  const z = Math.min(Math.abs(u) * hw, hw);
  const h = z <= zMeet ? rise - crown + Math.sqrt(crown * crown - z * z) : Math.sqrt(Math.max(0, rs * rs - (z - (hw - rs)) ** 2));
  return h / rise;
};
/** The body's section at height h (above the rails, with RAIL_TOP): how far out its surface is, and its outward normal (across, up). */
function section(h: number): { z: number; n: [number, number] } {
  const D = consist.dim;
  if (h <= D.eaves) return { z: D.width / 2, n: [1, 0] };
  const { hw, rs, rise, crown, hMeet } = arch();
  const a = h - D.eaves;
  if (a <= hMeet) {
    const dz = Math.sqrt(Math.max(0, rs * rs - a * a));
    return { z: hw - rs + dz, n: [dz / rs, a / rs] };
  }
  const dy = a - (rise - crown);
  const z = Math.sqrt(Math.max(0, crown * crown - dy * dy));
  return { z, n: [z / crown, dy / crown] };
}

/**
 * The car's side: its doors (centre, width, kind) and windows (centre, width), from its rear end
 * forwards. A door at each end (a single one, or the cab's), then a pair of windows, a double door,
 * a pair and so on to the far end: as many double doors as keep the windows nearest their real width
 * (two at the real length), with the real gaps beside each door (wider towards the
 * car's end, narrower towards its middle).
 */
function tubeLayout(c: CarEnds): { doors: { x: number; w: number; kind: 'double' | 'single' | 'cab' }[]; windows: { x: number; w: number }[] } {
  const [xa, xb] = unitBody(c);
  // (each end: its margin, its door, the gap to the windows)
  const ends = [c.cabRear, c.cabFront].map((cab) => (cab ? { margin: T.cab[0], door: T.cabDoor, gap: T.cab[1], kind: 'cab' as const } : { margin: T.gangway[0], door: T.single, gap: T.gangway[1], kind: 'single' as const }));
  const endRoom = ends.reduce((sum, e) => sum + e.margin + e.door + e.gap, 0);
  /** With k double doors: the windows' width (k + 1 pairs). */
  const width = (k: number) => (xb - xa - endRoom - (k + 1) * T.pillar - k * (T.gapOut + T.double + T.gapIn)) / (2 * (k + 1));
  const real = T.realWindow;
  let k = 0;
  for (let n = 1; n <= 8; n++) if (width(n) > 0.6 && Math.abs(width(n) - real) < Math.abs(width(k) - real)) k = n;
  const w = width(k);
  const doors: ReturnType<typeof tubeLayout>['doors'] = [];
  const windows: { x: number; w: number }[] = [];
  let x = xa;
  const door = (dw: number, kind: 'double' | 'single' | 'cab') => {
    doors.push({ x: x + dw / 2, w: dw, kind });
    x += dw;
  };
  const pair = () => {
    for (const j of [0, 1]) {
      windows.push({ x: x + w / 2, w });
      x += w + (j ? 0 : T.pillar);
    }
  };
  x += ends[0].margin;
  door(ends[0].door, ends[0].kind);
  x += ends[0].gap;
  pair();
  for (let n = 0; n < k; n++) {
    // (the gap towards the car's nearer end the wider; a door in the middle, narrow both sides)
    const towardsRear = n + 0.5 < k / 2;
    const middle = n + 0.5 === k / 2;
    x += towardsRear ? T.gapOut : T.gapIn;
    door(T.double, 'double');
    x += towardsRear || middle ? T.gapIn : T.gapOut;
    pair();
  }
  x += ends[1].gap;
  door(ends[1].door, ends[1].kind);
  return { doors, windows };
}

/** Where a car end rounds into the side: the corners' radius in plan. */
const END_CORNER_R = 0.12;
/**
 * A car end's outline in plan (every end alike, cab or not), from its middle out to the side, as
 * [half-width, back]: flat across its middle, then its bow, carried on straight and rounded into the full-width side on
 * END_CORNER_R, tangent to both.
 */
const END_PLAN = (() => {
  const bow = T.endBow.map(([b, h]) => [h, b]);
  const [[z0, b0], [z1, b1]] = bow.slice(-2);
  const hw = consist.dim.width / 2;
  const a = Math.atan2(b1 - b0, z1 - z0); // the bow's last stretch's angle back from square across
  const corner = b1 + Math.tan(a) * (hw - z1); // where it'd meet the side, carried on
  const t = END_CORNER_R * Math.tan((Math.PI / 2 - a) / 2); // from there to where the round meets each
  const [zc, bc] = [hw - END_CORNER_R, corner + t]; // the round's centre
  const from = Math.atan2(corner - t * Math.sin(a) - bc, hw - t * Math.cos(a) - zc);
  const round = Array.from({ length: 9 }, (_, i) => from * (1 - i / 8)).map((f) => [zc + END_CORNER_R * Math.cos(f), bc + END_CORNER_R * Math.sin(f)]);
  // (flat from the middle out to where the bow starts: the doors stand on it)
  return [[0, 0], ...bow.filter(([z]) => z < round[0][0]), ...round];
});
/** A car end's rounding back in plan at u across (−1 to 1), as a fraction of how far back its corners are (the nose's planRound). */
const endRound = (u: number) => {
  const plan = END_PLAN();
  const [hw, depth] = plan.at(-1)!;
  const z = Math.min(1, Math.abs(u)) * hw;
  const i = Math.max(1, plan.findIndex(([h]) => h >= z));
  const [[z0, b0], [z1, b1]] = [plan[i - 1], plan[i]];
  return (b0 + ((b1 - b0) * (z - z0)) / (z1 - z0)) / depth;
};

/** Half a cylinder along the car (as THREE builds one) laid as the roof: each point at ARCH's height at its place across (half-width hw, rise), `lift` above it. */
function archRoof(geo: THREE.CylinderGeometry, hw: number, rise: number, lift = 0): THREE.BufferGeometry {
  geo.rotateZ(Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 1e-6) p.setY(i, rise * ARCH(THREE.MathUtils.clamp(p.getZ(i) / hw, -1, 1)) + lift);
  geo.computeVertexNormals();
  return geo;
}

/**
 * The roof, from the shoulders up, swept along the car from xa to xb: its section (ARCH), except
 * over the door spans (x ranges) where up to nicheTop it's set back by `inset` along its normal
 * (the doors' niches), with their sides and tops; closed across each end (caps: unless where it carries on in another colour).
 */
function roofShell(xa: number, xb: number, spans: number[][], inset: number, nicheTop: number, caps: [boolean, boolean] = [true, true]): THREE.BufferGeometry {
  const D = consist.dim;
  const hw = D.width / 2;
  const N = 64;
  // The section's points across, from the right shoulder over to the left (as THREE's half cylinder, u = cos θ)
  const arc = Array.from({ length: N + 1 }, (_, j) => {
    const u = Math.cos((Math.PI * j) / N);
    return { z: u * hw, y: D.eaves + D.roofRise * ARCH(u) };
  });
  // (with a point exactly where it crosses nicheTop each side, so the full section and the niches' meet edge to edge)
  const outer = arc.flatMap((p, j) => {
    const q = arc[j - 1];
    if (!q || (q.y - nicheTop) * (p.y - nicheTop) >= 0) return [p];
    const k = (nicheTop - q.y) / (p.y - q.y);
    return [{ z: q.z + (p.z - q.z) * k, y: nicheTop }, p];
  });
  /** A point of the section set back by `inset` along its normal. */
  const back = (p: { z: number; y: number }) => {
    const { n } = section(p.y);
    const s = Math.sign(p.z) || 1;
    return { z: p.z - s * inset * n[0], y: p.y - inset * n[1] };
  };
  /** The section over a niche: set back below nicheTop, with a step out to the full section there. */
  const niche = (() => {
    const pts: { z: number; y: number }[] = [];
    outer.forEach((p, j) => {
      // (at nicheTop the step between the set-back and the full section: going up, out; coming down, in)
      if (p.y === nicheTop) pts.push(...((outer[j + 1]?.y ?? 0) > p.y ? [back(p), p] : [p, back(p)]));
      else pts.push(p.y < nicheTop ? back(p) : p);
    });
    return pts;
  })();
  const pos: number[] = [];
  const idx: number[] = [];
  /** A strip along x from x0 to x1 of a section's points. */
  const sweep = (pts: { z: number; y: number }[], x0: number, x1: number) => {
    const base = pos.length / 3;
    for (const p of pts) pos.push(x0, p.y, p.z, x1, p.y, p.z);
    // (wound to face outwards: the points run over the top from right to left)
    for (let j = 1; j < pts.length; j++) {
      const [a, b] = [base + 2 * (j - 1), base + 2 * j];
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  };
  /** A face across the car at x, between two sections' points (pairs in order): a niche's side, facing +x or (flip) −x. */
  const across = (x: number, a: { z: number; y: number }[], b: { z: number; y: number }[], flip: boolean) => {
    const base = pos.length / 3;
    a.forEach((p, i) => pos.push(x, p.y, p.z, x, b[i].y, b[i].z));
    for (let i = 1; i < a.length; i++) {
      const [s, t] = [base + 2 * (i - 1), base + 2 * i];
      idx.push(...(flip ? [s, t, s + 1, s + 1, t, t + 1] : [s, s + 1, t, s + 1, t + 1, t]));
    }
  };
  /** A niche's side face's edges, on one side of the car: the section from the shoulder up to nicheTop, and the same set back. */
  const jamb = (side: number) => {
    const full = outer.filter((p) => Math.sign(p.z) === side && p.y <= nicheTop).sort((a, b) => a.y - b.y);
    return { full, set: full.map(back) };
  };
  let from = xa;
  for (const [d0, d1] of [...spans.filter(([a, b]) => b > xa && a < xb).sort((p, q) => p[0] - q[0]), [xb, xb]]) {
    if (d0 > from) sweep(outer, from, d0);
    if (d1 > d0) {
      sweep(niche, d0, d1);
      for (const side of [1, -1]) {
        const { full, set } = jamb(side);
        // (each facing into the niche: at its start forwards, at its end back)
        for (const x of [d0, d1]) across(x, full, set, (x === d0) !== side > 0);
      }
    }
    from = d1;
  }
  // Closed across each end that's the car's (not where the roof only changes colour): a strip down
  // from each point to the shoulders' level below it (so an end drawn in to a bow keeps its bottom
  // edge along the body's top)
  for (const x of [xa, xb].filter((_, i) => caps[i])) {
    const base = pos.length / 3;
    for (const p of outer) pos.push(x, D.eaves, p.z, x, p.y, p.z);
    for (let j = 1; j < outer.length; j++) {
      const [b0, p0, b1, p1] = [base + 2 * (j - 1), base + 2 * (j - 1) + 1, base + 2 * j, base + 2 * j + 1];
      idx.push(...(x === xa ? [b0, p0, p1, b0, p1, b1] : [b0, p1, p0, b0, b1, p1]));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * A panel on the body's side from x0 to x1, its top following top(x, z) (heights with RAIL_TOP; z how far out the top is there), its
 * bottom h0, `out` proud of it: the corners at the back end (x0 if back0, else x1) rounded to r, the
 * top one, and the bottom one if roundBottom; following the section up into the arch, each point
 * moved along to clampX(x, h) (where the body ends there: round a cab's front corner).
 */
function sideStrip(g: THREE.Group, x0: number, x1: number, h0: number, top: (x: number, z: number) => number, side: 1 | -1, out: number, m: THREE.Material, r: number, back0: boolean, roundBottom: boolean, clampX: (x: number, h: number) => number = (x) => x): void {
  const COLS = 64;
  const ROWS = 24;
  // (columns closer together towards both ends: the rounded corners, and the cab's curved edge)
  const xs = Array.from({ length: COLS + 1 }, (_, i) => x0 + ((x1 - x0) * (1 - Math.cos((Math.PI * i) / COLS))) / 2);
  /** How far the top and bottom edges are pulled in at x, rounding the back corners. */
  const pull = (x: number) => {
    const d = back0 ? x - x0 : x1 - x;
    return d >= r ? 0 : r - Math.sqrt(Math.max(0, r * r - (r - d) ** 2));
  };
  const pos: number[] = [];
  const idx: number[] = [];
  xs.forEach((x, i) => {
    // (the top at where the column's top point ends up, once moved along to clampX: found by a few rounds)
    let t = top(x, consist.dim.width / 2);
    for (let k = 0; k < 6; k++) t = top(clampX(x, t), section(t).z);
    const [lo, hi] = [h0 + (roundBottom ? pull(x) : 0), t - pull(x)];
    for (let j = 0; j <= ROWS; j++) {
      const h = lo + ((hi - lo) * j) / ROWS;
      const { z, n: [nz, ny] } = section(h);
      pos.push(clampX(x, h), h + out * ny, side * (z + out * nz));
      if (i && j) {
        const [a, b] = [(i - 1) * (ROWS + 1) + j - 1, i * (ROWS + 1) + j - 1];
        idx.push(...(side > 0 ? [a, b, b + 1, a, b + 1, a + 1] : [a, b + 1, b, a, a + 1, b + 1]));
      }
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const p = mesh(geo, m);
  p.castShadow = false;
  g.add(p);
}

/** A panel on the body's side from x0 to x1 and h0 to h1 (with RAIL_TOP), `out` proud of it, following its section up into the arch. */
function sidePanel(g: THREE.Group, x0: number, x1: number, h0: number, h1: number, side: 1 | -1, out: number, m: THREE.Material, radius = 0, rounded: [boolean, boolean] = [true, true], corners: [boolean, boolean] = [true, true]): void {
  const n = Math.max(1, Math.ceil((Math.max(h1, consist.dim.eaves) - Math.max(h0, consist.dim.eaves)) / 0.04));
  // (corners rounded to `radius`, at most half the panel's height and width: finely sampled up it)
  const r = Math.min(radius, (h1 - h0) / 2, (x1 - x0) / 2);
  // (round each rounded corner, rows evenly by angle; between, as the section needs)
  const ARC = 16;
  const arc = (from: number, dir: 1 | -1) => Array.from({ length: ARC + 1 }, (_, i) => from + dir * r * (1 - Math.cos((Math.PI / 2) * (i / ARC))));
  const hs = r > 0
    ? [...new Set([...(corners[0] ? arc(h0, 1) : [h0]), ...(corners[1] ? arc(h1, -1) : [h1]), ...Array.from({ length: n + 1 }, (_, i) => h0 + ((h1 - h0) * i) / n)].map((h) => +h.toFixed(6)))].sort((a, b) => a - b)
    : [h0, ...(h0 < consist.dim.eaves && h1 > consist.dim.eaves ? [consist.dim.eaves] : []), ...Array.from({ length: n }, (_, i) => Math.max(h0, consist.dim.eaves) + ((h1 - Math.max(h0, consist.dim.eaves)) * (i + 1)) / n)].filter((h, i, a) => i === 0 || h > a[i - 1] + 1e-6);
  /** How far in each end is at height h. */
  const inset = (h: number) => {
    // (corners: whether the bottom and top ones are rounded)
    const d = Math.max(0, r - Math.min(corners[0] ? h - h0 : Infinity, corners[1] ? h1 - h : Infinity));
    return r > 0 ? r - Math.sqrt(Math.max(0, r * r - d * d)) : 0;
  };
  const pos: number[] = [];
  const idx: number[] = [];
  hs.forEach((h, i) => {
    const { z, n: [nz, ny] } = section(h);
    for (const x of [x0 + (rounded[0] ? inset(h) : 0), x1 - (rounded[1] ? inset(h) : 0)]) pos.push(x, h + out * ny, side * (z + out * nz));
    if (i) {
      const [a, b, c, d] = [2 * i - 2, 2 * i - 1, 2 * i, 2 * i + 1];
      // (facing out on either side)
      idx.push(...(side > 0 ? [a, b, d, a, d, c] : [a, d, b, a, c, d]));
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const p = mesh(geo, m);
  p.castShadow = false;
  g.add(p);
}

/** Clearance under the floor beside a bogie's centre (its frame) or a single axle's (its wheel), for the equipment boxes. */
function tubeUnderClear(single: boolean): number {
  return single ? UNIT_WHEEL_R + 0.3 : T.wheelbase / 2 + 0.9;
}
/** Whether a car is too short for even the smallest equipment box (0.9 m) between its bogies: then it runs on single axles. */
function tubeSingle(c: CarEnds): boolean {
  const inF = Math.min(c.cabFront ? consist.endBogie : T.bogieIn, c.len / 2 - 1.6);
  const inR = Math.min(c.cabRear ? consist.endBogie : T.bogieIn, c.len / 2 - 1.6);
  return c.len - inF - inR - 2 * tubeUnderClear(false) < 0.9;
}
/** A bogie's centre in from the car's end (T.bogieIn at a gangway, consist.endBogie at a cab), or a single axle's on a short car. */
function tubeBogieInset(c: CarEnds, front: boolean): number {
  const cab = front ? c.cabFront : c.cabRear;
  if (tubeSingle(c)) return Math.max(cab ? 2.4 : 1.8, c.len * 0.2);
  return Math.min(cab ? consist.endBogie : T.bogieIn, c.len / 2 - 1.6);
}

/** What a tube car's parts share: its frame along x, its side's layout and its materials. */
interface TubeCar {
  c: UnitCar;
  g: THREE.Group;
  W: number;
  bb: number;
  xa: number;
  xb: number;
  /** Where the red cab ends start (±Infinity without a cab). */
  ra: number;
  rb: number;
  /** Where the body's full outline ends towards the rear and the front (±Infinity at a cab). */
  fa: number;
  fb: number;
  /** How far back a plain end's corners are (the nose's rounding). */
  A: number;
  /** Whether each end (rear, front) is a plain end, drawn in to END_PLAN. */
  tapered: [boolean, boolean];
  endOutline: number[][];
  doors: ReturnType<typeof tubeLayout>['doors'];
  windows: { x: number; w: number }[];
  /** The doors' spans along x: their niches. */
  spans: number[][];
  nicheTop: number;
  m: { white: THREE.Material; red: THREE.Material; blue: THREE.Material; black: THREE.Material; dark: THREE.Material; glass: THREE.Material; step: THREE.Material };
}

function tubeCar(c: UnitCar): TubeCar {
  const D = consist.dim;
  const m = {
    white: mat(T.white, { roughness: 0.4 }),
    red: mat(T.red, { roughness: 0.4 }),
    blue: mat(T.blue, { roughness: 0.45 }),
    black: mat(T.black, { roughness: 0.5 }),
    dark: mat(T.under, { roughness: 0.8 }),
    glass: mat(T.glass, { roughness: 0.12, metalness: 0.4 }),
    step: mat(0xa9afb6, { metalness: 0.4, roughness: 0.45 }),
  };
  const [xa, xb] = unitBody(c);
  const { doors, windows } = tubeLayout(c);
  const A = noseRound();
  const tapered: [boolean, boolean] = [!c.cabRear, !c.cabFront];
  return {
    c, g: new THREE.Group(), W: D.width, bb: D.bodyBottom, xa, xb,
    // (at a cab, everything ahead of the cab door's front edge is red, sides and roof alike)
    ra: c.cabRear ? xa + T.cab[0] : -Infinity,
    rb: c.cabFront ? xb - T.cab[0] : Infinity,
    fa: tapered[0] ? xa + A : -Infinity,
    fb: tapered[1] ? xb - A : Infinity,
    A, tapered, endOutline: END_PLAN(), doors, windows,
    spans: doors.map((d) => [d.x - d.w / 2, d.x + d.w / 2]),
    nicheTop: y(T.doorTop),
    m,
  };
}

/**
 * A plain end's stretch (e: −1 the rear's, 1 the front's) from h0 up to h1: the body below the
 * shoulders is an extrusion of END_PLAN there, its outline `inset` in (no further back than the stretch).
 */
function tubeEndBlock(k: TubeCar, e: 1 | -1, h0: number, h1: number, m: THREE.Material, inset = 0): void {
  const end = e > 0 ? k.xb : k.xa;
  const pts = k.endOutline.filter(([hw]) => hw > 0).map(([hw, back]) => [Math.min(back + inset, k.A), hw - inset]);
  const outline = [...[...pts].reverse().map(([b, h]) => new THREE.Vector2(end - e * b, h)), ...pts.map(([b, h]) => new THREE.Vector2(end - e * b, -h))];
  // (the outline in x and z, extruded upwards: rotated, the shape's y is z and its depth runs down from h1)
  k.g.add(mesh(new THREE.ExtrudeGeometry(new THREE.Shape(outline), { depth: h1 - h0, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, h1, 0), m));
}
/** A roof piece over a plain end's stretch (its end at x = end, facing e) set back to the outline at the end. */
function tubeTaperEnd(k: TubeCar, geo: THREE.BufferGeometry, end: number, e: 1 | -1): void {
  curveRoofEnd(geo, end, -e, k.W / 2, k.A, false, endRound);
  geo.computeVertexNormals();
}
/** A plain end's stretch, [x0, x1] in order along x. */
const tubeEndPiece = (k: TubeCar, e: 1 | -1): [number, number] => (e > 0 ? [k.fb, k.xb] : [k.xa, k.fa]);

/** The plain side from a to b: blue below the skirt's top, white above (in place of each other, not over), red at the cab ends; tapered at a plain end. */
function tubePlainSide(k: TubeCar, a: number, b: number): void {
  const { g, W, bb, ra, rb, fa, fb, m } = k;
  const eaves = consist.dim.eaves;
  for (const [p, q, cab] of [[a, Math.min(b, ra), true], [Math.max(a, ra), Math.min(b, rb), false], [Math.max(a, rb), b, true]] as const) {
    if (q - p < 1e-6) continue;
    if (cab) {
      g.add(box(q - p, eaves - bb, W, m.red, (p + q) / 2, (bb + eaves) / 2, 0));
      continue;
    }
    const [p1, q1] = [Math.max(p, fa), Math.min(q, fb)];
    if (q1 - p1 > 1e-6) {
      g.add(box(q1 - p1, y(T.skirtTop) - bb, W, m.blue, (p1 + q1) / 2, (bb + y(T.skirtTop)) / 2, 0));
      g.add(box(q1 - p1, eaves - y(T.skirtTop), W, m.white, (p1 + q1) / 2, (y(T.skirtTop) + eaves) / 2, 0));
    }
    for (const [e, beyond] of [[-1, p < fa - 1e-6], [1, q > fb + 1e-6]] as const) {
      if (!beyond) continue;
      tubeEndBlock(k, e, bb, y(T.skirtTop), m.blue);
      tubeEndBlock(k, e, y(T.skirtTop), eaves, m.white);
    }
  }
}

/**
 * The body below the shoulders: boxes the full width, except over each door's niche (set back
 * T.doorIndent from its floor up), where the blue skirt runs only up to the step. At a cab the flat
 * sides stop where the front's corners begin.
 */
function tubeBodySides(k: TubeCar): void {
  const { c, g, W, bb, xa, xb, m } = k;
  const eaves = consist.dim.eaves;
  const sa = c.cabRear ? xa + noseRound() : xa;
  const sb = c.cabFront ? xb - noseRound() : xb;
  let from = sa;
  for (const [d0, d1] of [...k.spans, [sb, sb]]) {
    if (d0 > from) tubePlainSide(k, from, d0);
    if (d1 > d0) {
      const [, stepH] = T.step;
      g.add(box(d1 - d0, y(T.floor) - stepH - bb, W, m.blue, (d0 + d1) / 2, (bb + y(T.floor) - stepH) / 2, 0));
      g.add(box(d1 - d0, eaves - y(T.floor), W - 2 * T.doorIndent, m.white, (d0 + d1) / 2, (y(T.floor) + eaves) / 2, 0));
    }
    from = d1;
  }
}

/** The roof (see roofShell): white, set back over the niches, drawn in over each plain end; red over the cab ends, rounded over at the front. */
function tubeRoof(k: TubeCar): void {
  const { c, g, W, xa, xb, ra, rb, fa, fb, spans, nicheTop, m } = k;
  const IND = T.doorIndent;
  g.add(mesh(roofShell(Math.max(xa, ra, fa), Math.min(xb, rb, fb), spans, IND, nicheTop, [false, false]), m.white));
  for (const [e, on] of [[-1, k.tapered[0]], [1, k.tapered[1]]] as const) {
    if (!on) continue;
    const end = e > 0 ? xb : xa;
    const [x0, x1] = tubeEndPiece(k, e);
    const r = roofShell(x0, x1, [], IND, nicheTop, [x0 === end, x1 === end]);
    tubeTaperEnd(k, r, end, e);
    g.add(mesh(r, m.white));
  }
  for (const [cab, e] of [[c.cabFront, 1], [c.cabRear, -1]] as const) {
    if (!cab) continue;
    const end = e > 0 ? xb : xa;
    const r = e > 0 ? roofShell(rb, xb, [], IND, nicheTop, [false, true]) : roofShell(xa, ra, [], IND, nicheTop, [true, false]);
    curveRoofEnd(r, end, -e, W / 2, noseRound(), false, endRound);
    g.add(mesh(r, m.red));
  }
}

/** Dark grey across the roof's top, as far down each side as the doors rise, back from the red cab ends; drawn in over each plain end's taper. */
function tubeRoofStripe(k: TubeCar): void {
  const { g, W, xa, xb, ra, rb, fa, fb, tapered } = k;
  const D = consist.dim;
  const u = section(y(T.doorTop) + 0.08).z / (W / 2);
  const r0 = W / 2;
  const roofMat = mat(T.roof, { roughness: 0.6 });
  const pieces: [number, number, 1 | -1 | 0][] = [[Math.max(xa, ra, fa), Math.min(xb, rb, fb), 0]];
  if (tapered[0]) pieces.push([...tubeEndPiece(k, -1), -1]);
  if (tapered[1]) pieces.push([...tubeEndPiece(k, 1), 1]);
  for (const [x0, x1, e] of pieces) {
    const stripe = archRoof(new THREE.CylinderGeometry(r0, r0, x1 - x0, 48, 1, true, Math.acos(u), Math.acos(-u) - Math.acos(u)), W / 2, D.roofRise, 0.006).translate((x0 + x1) / 2, 0, 0);
    if (e) tubeTaperEnd(k, stripe, e > 0 ? xb : xa, e);
    const sm = mesh(stripe, roofMat, 0, D.eaves, 0);
    sm.castShadow = false;
    g.add(sm);
  }
}

/**
 * Under the body: the black skirt its whole length, square-cornered, set back from the sides and
 * from a cab's face (the wheels' tops behind it), following a plain end's taper in; then the
 * equipment boxes between the bogies.
 */
function tubeUnderframe(k: TubeCar): void {
  const { c, g, W, bb } = k;
  const IN = T.skirtIn;
  const [s0, s1] = [c.cabRear ? -c.len / 2 + IN : k.fa, c.cabFront ? c.len / 2 - IN : k.fb];
  const skirtMat = mat(T.black, { roughness: 0.6 });
  g.add(box(s1 - s0, T.frontSkirt, W - 2 * IN, skirtMat, (s0 + s1) / 2, bb - T.frontSkirt / 2, 0));
  if (k.tapered[0]) tubeEndBlock(k, -1, bb - T.frontSkirt, bb, skirtMat, IN);
  if (k.tapered[1]) tubeEndBlock(k, 1, bb - T.frontSkirt, bb, skirtMat, IN);
  const clear = tubeUnderClear(tubeSingle(c));
  const x0 = -c.len / 2 + bogieInset(c, false) + clear;
  const x1 = c.len / 2 - bogieInset(c, true) - clear;
  const pattern = [[1.6, 0.4], [0.9, 0.3], [2.2, 0.42], [1.2, 0.34], [1.8, 0.4]];
  const boxMat = mat(0x3a3e43, { roughness: 0.75 });
  let x = x0;
  for (let i = 0; x < x1 - 0.5; i++) {
    const [l0, h] = pattern[i % pattern.length];
    const l = Math.min(l0, x1 - x);
    g.add(box(l, h, W - 0.5, boxMat, x + l / 2, bb - h / 2, 0));
    x += l + 0.35;
  }
}

/**
 * A door on one side: its leaves at the back of its niche, up into the arch, a tall window in each
 * (the passenger doors red; the driver's white, the blue skirt carried on across it); a step along
 * its bottom, level with the floor, from the back of the niche to a little out from the side.
 */
function tubeDoor(k: TubeCar, d: TubeCar['doors'][number], side: 1 | -1): void {
  const { g, W, m } = k;
  const IND = T.doorIndent;
  const [x0, x1] = [d.x - d.w / 2, d.x + d.w / 2];
  sidePanel(g, x0, x1, y(T.floor), y(T.doorTop), side, 0.006 - IND, m.black);
  const leaves = d.kind === 'double' ? 2 : 1;
  const lw = (d.w - 0.03 - (leaves - 1) * 0.015) / leaves;
  const cab = d.kind === 'cab';
  for (let i = 0; i < leaves; i++) {
    const l0 = x0 + 0.015 + i * (lw + 0.015);
    sidePanel(g, l0, l0 + lw, y(T.floor) + 0.01, y(T.doorTop) - 0.015, side, 0.01 - IND, cab ? m.white : m.red);
    if (cab) sidePanel(g, l0, l0 + lw, y(T.floor) + 0.01, y(T.skirtTop), side, 0.012 - IND, m.blue);
    sidePanel(g, l0 + 0.08, l0 + lw - 0.08, y(T.doorPane[0]), y(T.doorPane[1]), side, 0.014 - IND, m.glass, T.winR);
  }
  const [stepOut, stepH] = T.step;
  g.add(box(d.w, stepH, IND + stepOut, m.step, d.x, y(T.floor) - stepH / 2, side * (W / 2 + (stepOut - IND) / 2)));
}

/** Both sides' doors, and their windows in a black surround under a black vent strip. */
function tubeDoorsAndWindows(k: TubeCar): void {
  const { g, m } = k;
  for (const side of [-1, 1] as const) {
    for (const d of k.doors) tubeDoor(k, d, side);
    for (const wdw of k.windows) {
      const [x0, x1] = [wdw.x - wdw.w / 2, wdw.x + wdw.w / 2];
      sidePanel(g, x0, x1, y(T.vent[0]), y(T.vent[1]), side, 0.008, m.black, Infinity);
      sidePanel(g, x0, x1, y(T.win[0]), y(T.win[1]), side, 0.006, m.black, T.winR);
      sidePanel(g, x0 + 0.035, x1 - 0.035, y(T.win[0]) + 0.035, y(T.win[1]) - 0.035, side, 0.01, m.glass, T.winR - 0.035);
    }
  }
}

/**
 * The operator's logo on the middle stretch between the doors: the middle pair of windows, or (with
 * a door in the middle) the pair just ahead of it; below the windows, centred between them and the skirt.
 */
function tubeLogo(k: TubeCar): void {
  if (!stock.emblem) return;
  const { windows } = k;
  const i = Math.floor(windows.length / 4);
  const x = (windows[2 * i].x + windows[2 * i + 1].x) / 2;
  const [h, maxW] = T.logo;
  for (const side of [1, -1]) addDbLogo(k.g, new THREE.Vector3(x, y((T.skirtTop + T.win[0]) / 2), side * (k.W / 2 + 0.008)), new THREE.Vector3(0, 0, side), h, stock.emblem, maxW);
}

/**
 * The windscreens wrapping round a cab's corners onto the sides (e: 1 the front's, −1 the rear's),
 * back to screenBack from the face, in the grey band and a black frame; the corners themselves are
 * the front's (see tubeFront).
 */
function tubeSideScreens(k: TubeCar, e: 1 | -1): void {
  const { c, g, W, bb, m } = k;
  const D = consist.dim;
  // (this end's body end, how far out from the car's middle)
  const end = e > 0 ? k.xb : -k.xa;
  const [p0, p1] = [e * (c.len / 2 - screenBack()), e * end];
  // (each point no further forward than the body reaches at its height: below the shoulders the
  // front's corner, leaning back by the nose's depth from the face at the body's bottom to the body's
  // end at the shoulders, see tubeProfile; above, the roof's edge rounded back over the corners, and a
  // centimetre over it, the roof being faceted, its edge chords between the curve's points)
  const face = c.len / 2;
  const edge = (h: number) => (h <= D.eaves ? face - ((face - end) * (h - bb)) / (D.eaves - bb) - noseRound() : end - noseRound() * endRound(section(h).z / (W / 2)) + 0.01);
  const clampX = (x: number, h: number) => (e > 0 ? Math.min(x, edge(h)) : Math.max(x, -edge(h)));
  const [x0, x1] = [Math.min(p0, p1), Math.max(p0, p1)];
  if (x1 - x0 < 1e-3) return;
  const [, , sBottom] = T.screen;
  // (the grey band carried on along the side past them by as much as it's deep above them)
  const g0 = e * (c.len / 2 - screenBack() - T.greyAbove);
  // (the top edge carrying on the front's: as far round from the front's middle as how far out it is
  // and back from the body's end, no less far back than the front's corner there)
  const topAt = (x: number, z: number) => screenTopAt(z + Math.max(end - Math.abs(x), noseRound() * endRound(z / (W / 2))));
  const back0 = e > 0;
  for (const side of [-1, 1] as const) {
    sideStrip(g, Math.min(g0, p1), Math.max(g0, p1), y(sBottom - T.greyBelow), (x, z) => topAt(x, z) + T.greyAbove, side, 0.006, mat(T.grey, { roughness: 0.5 }), T.greyR, back0, true, clampX);
    // (the top back corners rounded, the frame's concentric)
    sideStrip(g, e > 0 ? x0 - 0.02 : x0, e > 0 ? x1 : x1 + 0.02, y(sBottom) - 0.02, (x, z) => topAt(x, z) + 0.02, side, 0.009, m.black, T.sideScreenR + 0.02, back0, false, clampX);
    sideStrip(g, x0, x1, y(sBottom), topAt, side, 0.012, m.glass, T.sideScreenR, back0, false, clampX);
  }
}

/** A plain end (no way through to the next car), its face at x0 facing e: a door with a window in its middle, outlined in black. */
function tubeEndDoor(k: TubeCar, e: 1 | -1, x0: number): void {
  const { g, bb, m } = k;
  const [dw, dTop] = T.endDoor;
  const [pw, p0, p1] = T.endPane;
  const at = (out: number) => x0 + e * out;
  for (const z of [-dw / 2, dw / 2]) g.add(box(0.008, y(dTop) - bb, 0.02, m.black, at(0.004), (bb + y(dTop)) / 2, z));
  g.add(box(0.008, 0.02, dw, m.black, at(0.004), y(dTop), 0));
  g.add(box(0.008, y(p1) - y(p0) + 0.06, pw + 0.06, m.black, at(0.004), y((p0 + p1) / 2), 0));
  g.add(box(0.008, y(p1) - y(p0), pw, m.glass, at(0.008), y((p0 + p1) / 2), 0));
}

/** A car: white, its doors red, a blue skirt; the roof arched over from the shoulders, dark grey across its top. */
function makeTubeCar(c: UnitCar, index: number): Car {
  const k = tubeCar(c);
  tubeBodySides(k);
  tubeRoof(k);
  tubeRoofStripe(k);
  tubeUnderframe(k);
  tubeDoorsAndWindows(k);
  tubeLogo(k);
  if (c.cabFront) tubeSideScreens(k, 1);
  if (c.cabRear) tubeSideScreens(k, -1);
  if (!c.cabFront) tubeEndDoor(k, 1, k.xb);
  if (!c.cabRear) tubeEndDoor(k, -1, k.xa);
  const { g } = k;
  if (c.cabFront) buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false, bogieIn: bogieInset(c, true) });
  if (c.cabRear) buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index), bogieIn: bogieInset(c, false) });
  return unitRunningGear(g, c, k.m.dark);
}

/** The front's profile: upright all the way up, straight into the roof's arch (a sharp edge there). */
function tubeProfile(f: NoseFrame): THREE.Curve<THREE.Vector2> {
  const { xF, xR, bb, eavesN } = f;
  const [a, b] = [new THREE.Vector2(xF, bb), new THREE.Vector2(xR, eavesN)];
  return new THREE.CubicBezierCurve(a, a.clone().lerp(b, 1 / 3), a.clone().lerp(b, 2 / 3), b);
}
/**
 * The cab front: red, a grey band across it at the windscreens' level (between them and the door,
 * and a little below them); the windscreens either side of the emergency door, a window in the
 * door, its handles full height either side; the destination box over the door.
 */
function tubeFront(c: NoseCtx): void {
  const { D, tAtY, patch } = c;
  // (the car's own glass, as the side windows' and the windscreens' wrapping round onto the sides)
  const glass = mat(T.glass, { roughness: 0.12, metalness: 0.4 });
  const [s0, s1, sBottom] = T.screen;
  // (the top edge as one line with the sides': see screenTopAt; round the corners the surface also
  // runs back from the face, by their rounding in plan, so it meets the sides' at their start)
  const screenTop = (u: number) => screenTopAt(Math.abs(u) * (D.width / 2) + noseRound() * endRound(u));
  const black = mat(T.black, { roughness: 0.4 });
  const [du] = T.door;
  patch((u) => tAtY(u, y(sBottom - T.greyBelow)), (u) => tAtY(u, screenTop(u) + T.greyAbove), -1, 1, 0.006, mat(T.grey, { roughness: 0.5 }));
  // Each pane in a thin black frame (the windscreens, and the door's between its handles), its corners
  // rounded to T.screenR (the frame's concentric): those at either edge (round0, round1), not where a
  // windscreen carries on round onto the side
  const hw = D.width / 2;
  const pane = (u0: number, u1: number, round0: boolean, round1: boolean) => {
    for (const [grow, r, out, m] of [[0.02, T.screenR + 0.02, 0.009, black], [0, T.screenR, 0.012, glass]] as const) {
      const [a, b] = [Math.max(-1, u0 - (round0 ? grow / hw : 0.015)), Math.min(1, u1 + (round1 ? grow / hw : 0.015))];
      /** How far in the top and bottom edges are at u (metres along the face from the nearer rounded edge). */
      const inset = (u: number) => {
        const d = Math.min(round0 ? (u - a) * hw : Infinity, round1 ? (b - u) * hw : Infinity);
        return d >= r ? 0 : r - Math.sqrt(Math.max(0, r * r - (r - d) ** 2));
      };
      patch((u) => tAtY(u, y(sBottom) - grow + inset(u)), (u) => tAtY(u, screenTop(u) + grow - inset(u)), a, b, out, m);
    }
  };
  pane(s0, s1, true, false);
  pane(-s1, -s0, false, true);
  pane(-du + T.doorPaneIn, du - T.doorPaneIn, true, true);
  // The door's handles either side of it, standing proud: from level with the side doors' bottoms up
  // to the curve the windscreens' tops follow
  const hu = 0.025 / (D.width / 2);
  for (const u of [-du, du]) patch((uu) => tAtY(uu, y(T.floor)), (uu) => tAtY(uu, screenTop(uu)), u - hu / 2, u + hu / 2, 0.02, mat(0x2a2d31, { metalness: 0.4, roughness: 0.4 }));
  // The destination box: a dark frame round a lit blind, the lettering on it
  const [eu, e0, e1] = T.dest;
  patch((u) => tAtY(u, y(e0)), (u) => tAtY(u, y(e1)), -eu, eu, 0.01, black);
  patch((u) => tAtY(u, y(e0) + 0.025), (u) => tAtY(u, y(e1) - 0.025), -eu + 0.02, eu - 0.02, 0.013, mat(0xe9ecee, { roughness: 0.4, emissive: 0xe9ecee, emissiveIntensity: 0.25 }));
  const words = letterGeometry(letterFont(), stock.lettering, { capHeight: 0.55 * (e1 - e0 - 0.05), depth: 0.002, tracking: 0.08, maxWidth: Infinity });
  if (words) {
    words.computeBoundingBox();
    const bx = words.boundingBox!;
    const fit = Math.min(1, (2 * (eu - 0.04) * D.width) / 2 / (bx.max.x - bx.min.x));
    words.translate(-(bx.min.x + bx.max.x) / 2, -(bx.min.y + bx.max.y) / 2, 0).scale(fit, fit, 1);
    const t = tAtY(0, y((e0 + e1) / 2));
    const n = c.normal(t, 0);
    const m = mesh(words, mat(0x1c1f22, { roughness: 0.5 }));
    m.position.copy(c.surf(t, 0)).addScaledVector(n, 0.02);
    uprightOn(m, n);
    m.castShadow = false;
    c.g.add(m);
  }
}
/** Two marker lamps high in the arch and two headlamps low down: each white at the front of the train, red at its back. */
function tubeLamps(c: NoseCtx): void {
  const { g, o, surf, normal, tAtY } = c;
  for (const [u0, h, r] of [[T.marker[0], T.marker[1], 0.055], [T.head[0], T.head[1], 0.09]] as const)
    for (const u of [-u0, u0]) {
      const t = tAtY(u, y(h));
      const p = surf(t, u);
      const n = normal(t, u);
      lampOn(g, p.clone().addScaledVector(n, -0.006), n, r + 0.025, mat(T.black, { roughness: 0.4 }));
      // (each one lamp that's either, so reversing turns it from white to red, not off)
      lampOn(g, p, n, r, dualLampMaterial(o.frontOfTrain, o.rearOfTrain));
    }
}

const TUBE_NOSE: NoseType = {
  body: () => T.red,
  profile: tubeProfile,
  plan: endRound,
  roof: ARCH,
  // (the coupler centred on the black panel's bottom edge)
  couplerY: (c) => c.bb - T.frontSkirt,
  front: tubeFront,
  lamps: tubeLamps,
};
export const TUBE_UNIT = { ownBogies: true, endWheelbase: T.wheelbase, single: tubeSingle, inset: tubeBogieInset };

/** The train: 3-car units, two to a train as run. */
export const TUBE_1973: UnitType = {
  ...TUBE_UNIT,
  // (each unit a driving motor car, a trailer and an uncoupling non-driving motor car, the two coupled
  // at the latter, as close as the cars within a unit)
  pairedUnits: true,
  unitGap: EMU_SPECS.tube73.dim.jointGap,
  endPlan: () => END_PLAN().map(([hw, back]) => [back, hw]),
  // (no gangways: each car's end a plain wall, a drawbar under the floor to the next)
  shortCoupled: true,
  drawbars: () =>
    consist.unitCars.flatMap((c, k) => (k < consist.unitCars.length - 1 && !c.cabRear ? [{ mesh: mesh(new THREE.BoxGeometry(0.22, 0.16, 1), mat(T.under, { roughness: 0.8 })), k, inA: 0.6, inB: 0.6, y: consist.dim.bodyBottom - 0.2 }] : [])),
  powerSupply: 'fourRail',
  nose: TUBE_NOSE,
  spec: EMU_SPECS.tube73,
  form: unitRun((n) => rankedUnits(n, { 3: 0, 2: 1, 1: 2 })),
  cabBody: () => noseRound() + T.cab[0] + T.cabDoor,
  build: makeTubeCar,
  doors: (c) => tubeLayout(c).doors.filter((d) => d.kind !== 'cab').map((d) => d.x),
};
