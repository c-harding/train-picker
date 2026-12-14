import { RHB_WOOD } from '../../stationStyles';
import * as THREE from 'three';
import { bias, bisect, flatOn, mat, mesh } from '../../util';
import { addEmblemAt, EMBLEM_H } from '../kit/lettering';
import { RAIL_TOP } from '../../railway';
import type { CarSpec, UnitType } from '../types';
import { consist } from '../consist';
import { lampMaterial, lampOn, roundedRectGeo } from '../kit/parts';
import { rankedUnits, unitCars, unitSaloon, type UnitSpec } from '../kit/units';
import { grabHandles, type NoseCtx, type NoseFrame, type NoseType, seamedDoor } from '../kit/nose';
import { DESIRO_ML, desiroBlackBand, desiroCouplerY, desiroPane, makeDesiroCar, WIN_SURROUND } from '../kit/desiroCar';

/** Where the roof's grey starts, above the rails (the arch below it is red). */
const GREY_FROM = 3.15;
/** The Allegra's body, cab and cab bogie: the roof's arch from the driver's door top, red up to GREY_FROM and grey above. */
const ALLEGRA_SPEC: UnitSpec = { dim: { bodyBottom: RAIL_TOP + 0.84, eaves: RAIL_TOP + 2.83, roofRise: 0.82, planRound: 0 /* its nose rounds in plan by its own semi-ellipse */, nose: 1.37 /* where the flat side starts */, jointGap: 0.6, width: 2.65 }, cabExtra: 1.6, endBogie: 3.0 };

/** How the Allegra's units rank, best first: 3 cars (as built), then 4, 2, 1. */
const ALLEGRA_UNIT_RANK: Record<number, number> = { 3: 0, 4: 1, 2: 2, 1: 3 };

/**
 * The RhB's Allegra: red all over with a thin light line along the bottom, a light grey
 * roof, dark grey skirts, light grey single-leaf doors (a window high in the middle).
 */
const ALLEGRA_L: typeof DESIRO_ML = {
  ...DESIRO_ML,
  white: 0xd71f2b, red: 0xd71f2b, orange: 0xd9dadb, black: 0x4a4e52, roof: 0xb9bcbe, lettering: 0xffffff, logo: 0xffffff,
  // The light line 0.97–1.03 m above the rails; the red down to 0.84 m, a dark skirt below it
  redTop: 2.8, orangeTop: 1.03, orangeBottom: 0.97, blackTop: 0.84,
  win: [1.65, 2.8], strip: [1.65, 2.8], winW: 1.4, pillar: 0.15, endGap: 0.7, doorGap: 0.6, stripGap: 0.6,
  door: { w: 1.0, top: 2.95, paneW: 0.45, paneX: 0, pane: [1.85, 2.7] },
  doorBorder: true,
  wheelbase: 2.2,
  screenBottom: 1.9,
  // driverWin: where the passenger windows may start, behind the driver's door
  driverWin: { x: [2.9, 3.6], y: [2.0, 2.8] },
  // Level with the RhB coaches' couplers, which it couples to
  coupler: 0.61, lamps: 1.25,
  skirt: 0.25, noseSkirt: 0.25,
  skirtBand: { h: 0.22, color: 0x4a4e52 },
  cabRaise: 0, hump: 0,
  letterCap: 0.22, letterGap: 0.06,
  singleLeaf: true,
  doorColor: 0xa9adb0,
  // The driver's door: centre back from the nose tip, width, heights, and its window's heights
  cabDoor: { centre: 1.855 /* front handle midway between the start of the nose's curve and the door's border */, w: 0.68, y: [1.06, 2.83], win: [1.65, 2.76] },
  roofBox: false,
  archedRoof: { greyFrom: GREY_FROM },
};
const ALLEGRA_NOSE: NoseType = {
  body: () => consist.desiro!.white,
  cabRaise: () => consist.desiro!.cabRaise,
  profile: allegraProfile,
  semiElliptic: true,
  setIn: allegraSetIn,
  front: allegraFront,
  logo: allegraLogo,
  lamps: allegraLamps,
  couplerY: desiroCouplerY,
  // With no nose skirt in front of it: further forward, up to the nose's bottom edge
  plough: { top: (c) => c.bb, ahead: 0.35 },
  extras: allegraExtras,
};
export const ALLEGRA: UnitType = {
  driverWindow: () => ALLEGRA_L.cabDoor!.centre,
  powerSupply: 'overhead', nose: ALLEGRA_NOSE, spec: ALLEGRA_SPEC, desiro: ALLEGRA_L, glass: [0x1a2128, 0.3],
  joint: () => [RAIL_TOP + 0.25, RAIL_TOP + 3.0], // from the skirt's bottom to just under the grey roof
  build: makeDesiroCar, form: allegraForm,
  pantos: (i, m) => [i === 0 ? 'raised' : null, i === m - 1 ? 'folded' : null],
  pantoWidth: 1.45, // (the Swiss standard)
  stationStyle: RHB_WOOD, // (the Rhaetian Railway's timber stations)
  doors: (c) => { const [pa, pb] = unitSaloon(c); return [(pa + pb) / 2]; },
};

/** Up to 4 cars, units by ALLEGRA_UNIT_RANK; above that one unit (4 cars from 6), leaving the rest to the coaches. */
function allegraForm(n: number, L: number): CarSpec[] {
  return unitCars(n <= 4 ? rankedUnits(n, ALLEGRA_UNIT_RANK) : [n >= 6 ? 4 : 3], L);
}


/** The Allegra's profile: leaning back a little from the foot, then curving back more and more into the roof above the door. */
function allegraProfile(f: NoseFrame): THREE.Curve<THREE.Vector2> {
  const { xF, xR, bb, eavesN, dir, D } = f;
  return new THREE.CubicBezierCurve(
    new THREE.Vector2(xF, bb),
    new THREE.Vector2(xF - dir * 0.15 * D.nose, bb + 0.55 * (eavesN - bb)),
    new THREE.Vector2(xF - dir * 0.88 * D.nose, eavesN - 0.01),
    new THREE.Vector2(xR, eavesN),
  );
}
/**
 * The windscreen frame set into the nose: its border's bottom (yB) is level; its sides are
 * the nose cut by two sloping planes, through points A on the nose at yB (half the width
 * apart) and the line where the roof turns grey (yg). f(y): the planes' half-width at y.
 */
function allegraWindscreenFrame(c: NoseCtx) {
  const { W, D, surf, tAtY } = c;
  const L = consist.desiro!;
  const yB = RAIL_TOP + L.win[0] - 0.05;
  const yT = RAIL_TOP + L.win[1] + 0.05;
  const yg = RAIL_TOP + GREY_FROM;
  const zA = 0.25 * W;
  const zg = (W / 2) * Math.sqrt(Math.max(0, 1 - ((yg - D.eaves) / D.roofRise) ** 2));
  const f = (y: number) => zA + ((zg - zA) * (y - yB)) / (yg - yB);
  const uAt = (y: number) => Math.min(0.999, f(y) / (W / 2));
  const onN = (u: number, y: number) => surf(tAtY(u, y), u);
  const X0 = (y: number) => onN(uAt(y), y).x;
  // Above the grey line the edge has left the nose, so X carries on as a parabola
  // fitted through three points just below it
  const [q1, q2, q3] = [yg - 0.25, yg - 0.15, yg - 0.05].map((yy) => X0(yy));
  const s2 = (q3 - 2 * q2 + q1) / 0.01;
  const s1 = (q3 - q1) / 0.2 + s2 * 0.1; // the slope at yg − 0.05
  const X = (y: number) => (y <= yg - 0.05 ? X0(y) : q3 + s1 * (y - yg + 0.05) + 0.5 * s2 * (y - yg + 0.05) ** 2);
  // G: halfway down from the border's bottom to the light line's top; the flat face reaches
  // down to G-G', where the lip slopes down from it at 45° to meet the nose
  const yG = (yB + RAIL_TOP + L.orangeTop) / 2;
  const xG = X(yG);
  /** Where the lip meets the nose at u: t there (as far below G-G' as the nose is ahead of the flat face; beyond the face, level with G-G'). */
  const lipT = (u: number) => {
    const tG = tAtY(u, yG);
    if (Math.abs(u) >= uAt(yG)) return tG;
    const ahead = (t: number) => {
      const p = surf(t, u);
      return c.dir * (p.x - xG) - (yG - p.y);
    };
    const [lo, hi] = bisect(0, tG, (t) => ahead(t) < 0, 40);
    return (lo + hi) / 2;
  };
  return { yB, yT, yg, yG, f, uAt, onN, X, lipT };
}
type AllegraFrame = ReturnType<typeof allegraWindscreenFrame>;
/** Each nose's windscreen frame, for the hooks after setIn. */
const frames = new WeakMap<NoseCtx, AllegraFrame>();
/**
 * The line the cab side window's front edge runs along (CD, see allegraCDEF), carried on down the
 * nose: `level(y, sgn, dist)` the point `dist` round the nose, level, from AB at height y (the arc
 * to the flank if dist is Infinity); `pillar` how far round CD is from AB.
 */
function sideWindowLine(c: NoseCtx, AWf: AllegraFrame) {
  const { uAt, onN } = AWf;
  const level = (y: number, sgn: number, dist: number) => {
    const N = 200;
    const u0 = uAt(y);
    let prev = onN(sgn * u0, y);
    let arc = 0;
    for (let k = 1; k <= N; k++) {
      const u = u0 + ((1 - u0) * k) / N;
      const q = onN(sgn * u, y);
      const step = q.distanceTo(prev);
      if (arc + step >= dist) return { at: prev.clone().lerp(q, (dist - arc) / step), arc: dist };
      arc += step;
      prev = q;
    }
    return { at: prev, arc };
  };
  // (how far round from AB the corner is where the nose, the roof's arch and the flat side meet:
  // level along the nose at the eaves, from AB to its edge)
  return { level, pillar: level(c.D.eaves, 1, Infinity).arc };
}
/**
 * Construction points per side (u < 0, then u > 0): CD runs parallel to the windscreen's side
 * edge AB (its border's outside), at every height as far round the nose from it, level and away
 * from the middle, as the corner where the nose, the roof's arch and the flat side meet is at the
 * eaves (the nose's edge there): the cab side window's border's front edge runs along it, from
 * that corner down. E and F lie on it at the border's top and bottom.
 */
function allegraCDEF(c: NoseCtx, AWf: AllegraFrame) {
  const { yB, yT, uAt, onN } = AWf;
  const { level, pillar } = sideWindowLine(c, AWf);
  return [-1, 1].map((sgn) => {
    const A = onN(sgn * uAt(yB), yB);
    const B = onN(sgn * uAt(yT), yT);
    const off = (yy: number) => level(yy, sgn, pillar).at;
    const C = off(yB);
    const D = off(yT);
    const curve: THREE.Vector3[] = [];
    for (let i = 0; i <= 48; i++) curve.push(off(yB - 0.4 + ((yT - yB + 0.8) * i) / 48));
    const at = (yy: number) => {
      for (let k = 1; k < curve.length; k++) {
        const a = curve[k - 1];
        const b = curve[k];
        if ((a.y - yy) * (b.y - yy) <= 0 && a.y !== b.y) return a.clone().lerp(b, (yy - a.y) / (b.y - a.y));
      }
      return (yy < curve[0].y ? curve[0] : curve[curve.length - 1]).clone();
    };
    return { sgn, A, B, C, D, E: at(yT), F: at(yB), at };
  });
}
/** The nose round its set-in windscreen: below G-G' and beside it. roofCut(z): how far the roof is cut back at z for the border running up into it. */
function allegraSetIn(c: NoseCtx): { roofCut: (z: number) => number } {
  const { surf, W, dir, xR } = c;
  const AWf = allegraWindscreenFrame(c);
  frames.set(c, AWf);
  const { yG, yg, uAt, f, X } = AWf;
  lowerNose(c, AWf, AWf.lipT);
  // (beside the windscreen, from G-G' up: the lamps' surrounds may reach up onto them)
  for (const [lo, hi] of [[uAt, () => 1], [() => -1, (y: number) => -uAt(y)]] as [(y: number) => number, (y: number) => number][]) {
    const [rows, cols] = [200, 70];
    faceGrid(c, AWf, rows, cols, (i, j) => {
      const y = yG + ((yg - yG) * i) / rows;
      const u = lo(y) + (hi(y) - lo(y)) * (j / cols);
      return [c.tAtY(u, y), u];
    });
  }
  return {
    roofCut: (z) => {
      const yt = surf(1, THREE.MathUtils.clamp(z / (W / 2), -0.999, 0.999)).y;
      return Math.abs(z) > f(yg) ? 0 : Math.max(0, dir * (xR - X(yt)));
    },
  };
}
function allegraFront(c: NoseCtx): void {
  const { g, W, dir, o, body, glass, surf, tAtY, patch, gridMesh } = c;
  const AW = frames.get(c)!;
  const L = consist.desiro!;
  desiroBlackBand(c);
  {
    const { yB, yT, yg, yG, f, uAt, X } = AW;
    const L = consist.desiro!;
    const black = mat(L.black, { roughness: 0.4 });
    // The border: straight across at every height between the sloping planes, from yB
    // (outside A, from the plane) up to the roof's arch, the nose in front of it cut away
    const zgA = f(yg);
    const archTop = (z: number) => surf(1, THREE.MathUtils.clamp(z / (W / 2), -0.999, 0.999)).y;
    const lowAt = (z: number) => Math.max(yB, yB + ((Math.abs(z) - f(yB)) * (yg - yB)) / (zgA - f(yB)));
    // Black up to the grey line, yg; above it the roof's light grey
    gridMesh(40, 48, (a, b) => {
      const z = (2 * b - 1) * zgA * 0.999;
      const y = lowAt(z) + (Math.min(yg, archTop(z)) - lowAt(z)) * a;
      return new THREE.Vector3(X(y), y, z);
    }, black);
    gridMesh(24, 48, (a, b) => {
      const z = (2 * b - 1) * zgA * 0.999;
      const y0 = Math.min(yg, archTop(z));
      const y = y0 + (archTop(z) - y0) * a;
      return new THREE.Vector3(X(y), y, z);
    }, mat(L.roof, { roughness: 0.55 }));
    // The glass inside it
    gridMesh(20, 8, (a, b) => {
      const y = yB + 0.05 + (yT - yB - 0.1) * a;
      return new THREE.Vector3(X(y) + dir * 0.006, y, (2 * b - 1) * (f(y) - 0.05));
    }, glass);
    // Below the border, down to G-G': body, straight across at every height
    gridMesh(12, 24, (a, b) => {
      const y = yG + (yB - yG) * a;
      return new THREE.Vector3(X(y), y, (2 * b - 1) * f(y));
    }, body);
    // The lip below G-G': from the flat face's bottom edge down at 45° to the nose (see lipT),
    // level with it across the car at every point
    {
      const ua = uAt(yG);
      gridMesh(1, 48, (a, b) => {
        const u = -ua + 2 * ua * b;
        const n = surf(AW.lipT(u), u);
        return a ? n : new THREE.Vector3(X(yG), yG, n.z);
      }, body);
    }
  }
  // A headlight high in the middle, on the border above the windscreen
  {
    const w1 = RAIL_TOP + L.win[1];
    const ly = (w1 + RAIL_TOP + GREY_FROM) / 2 + 0.02;
    const slope = (AW.X(ly + 0.01) - AW.X(ly - 0.01)) / 0.02;
    const n = new THREE.Vector3(1, -slope, 0).normalize().multiplyScalar(dir);
    if (n.x * dir < 0) n.negate();
    lampOn(g, new THREE.Vector3(AW.X(ly), ly, 0).addScaledVector(n, -0.007), n, 0.1, // its back just into the flat face: lampOn's lift for curved noses would leave it floating
       lampMaterial('white', o.frontOfTrain));
  }
  // The thin light line along the bottom of the sides, carried round the front
  patch((u) => tAtY(u, RAIL_TOP + L.orangeBottom), (u) => tAtY(u, RAIL_TOP + L.orangeTop), -1, 1, 0.012, mat(L.orange, { roughness: 0.5 }));
}
/** The emblem on the flat face below the windscreen's border, square to it, as tall as fits with a margin above and below. */
function allegraLogo(c: NoseCtx): void {
  const { yB, yG, X } = frames.get(c)!;
  const margin = 0.04;
  const y = (yB + yG) / 2;
  const slope = (X(y + 0.01) - X(y - 0.01)) / 0.02;
  const n = new THREE.Vector3(1, -slope, 0).normalize().multiplyScalar(c.dir);
  addEmblemAt(c.g, new THREE.Vector3(X(y), y, 0).addScaledVector(n, 0.004), n, Math.min(0.45, (yB - yG - 2 * margin) / EMBLEM_H));
}
/**
 * The lower lamps' clusters: the margin above and below them (from the light line and the lip),
 * the surround round the headlight and between the lamps (half a window's), round the tail light
 * (a window's), and the tail light's size against the headlight's.
 */
const LAMPS = { margin: 0.02, gap: WIN_SURROUND / 2, tailPad: WIN_SURROUND, tail: 6 / 11 };
type LampLayout = {
  /** The surround's bottom, its top at |z| across (a line touching both lamps' cutouts from above, a gap clear), its inside edge across at height y, and its outside edge. */
  y0: number;
  top: (z: number) => number;
  inner: (y: number) => number;
  outer: number;
  /** Each lamp's middle (on side +z: mirrored on the other), facing straight ahead, its radius, and which. */
  lamps: { y: number; z: number; r: number; head: boolean }[];
};
const lampLayouts = new WeakMap<NoseCtx, LampLayout>();
/**
 * The lower lamps' layout, between the light line and the lip below the windscreen: on each side a
 * black surround, part of the nose's face, its inside edge carrying on the side window's front
 * edge's line down the nose; in it the tail light, then the headlight outboard, as big as fits.
 */
function lampLayout(c: NoseCtx, AWf: AllegraFrame): LampLayout {
  const known = lampLayouts.get(c);
  if (known) return known;
  const L = consist.desiro!;
  const { margin, gap, tailPad, tail } = LAMPS;
  const [y0, y1] = [RAIL_TOP + L.orangeTop + margin, AWf.yG - margin];
  const y = (y0 + y1) / 2;
  const r = (y1 - y0) / 2 - gap;
  const { level, pillar } = sideWindowLine(c, AWf);
  // (the inside edge every 2 cm up, for looking up across)
  const ys = Array.from({ length: Math.ceil((y1 - y0) / 0.02) + 1 }, (_, i) => Math.min(y1, y0 + i * 0.02));
  const zs = ys.map((yy) => Math.abs(level(yy, 1, pillar).at.z));
  const inner = (yy: number) => {
    const k = THREE.MathUtils.clamp((yy - y0) / 0.02, 0, ys.length - 1.001);
    const i = Math.floor(k);
    return zs[i] + (zs[i + 1] - zs[i]) * (k - i);
  };
  // (as they're seen from ahead: the tail light down in the corner between the inside edge and the
  // bottom, its surround's width from each (from every point of the sloping edge); the headlight
  // outboard of it, a gap from it)
  const rt = r * tail;
  const yt = y0 + tailPad + rt;
  let zt = 0;
  for (let k = 0; k <= 40; k++) {
    const ye = yt - (rt + tailPad) + ((2 * (rt + tailPad)) * k) / 40;
    zt = Math.max(zt, inner(ye) + Math.sqrt(Math.max(0, (rt + tailPad) ** 2 - (ye - yt) ** 2)));
  }
  const lamps = [
    { y: yt, z: zt, r: rt, head: false },
    { y, z: zt + Math.sqrt((rt + gap + r) ** 2 - (y - yt) ** 2), r, head: true },
  ];
  // (its top: the line touching both cutouts grown by their surrounds, from above; its outside
  // edge as far beyond the headlight as its surround)
  const [t, h] = lamps;
  const [Rt, Rh] = [t.r + tailPad, h.r + gap];
  const [dz, dy] = [h.z - t.z, h.y - t.y];
  const d = Math.hypot(dz, dy);
  const a = Math.atan2(dy, dz) + Math.acos((Rt - Rh) / d); // (its upward normal's angle: n·(h − t) = Rt − Rh)
  const [nz, ny] = [Math.cos(a), Math.sin(a)];
  const c0 = nz * h.z + ny * h.y + Rh;
  const layout = { y0, top: (z: number) => (c0 - nz * z) / ny, inner, outer: h.z + h.r + gap, lamps };
  lampLayouts.set(c, layout);
  return layout;
}
/** The nose below the lip (t from 0 up to top(u)): see faceGrid. */
function lowerNose(c: NoseCtx, AWf: AllegraFrame, top: (u: number) => number): void {
  const [rows, cols] = [90, 260];
  // (each column's top found once)
  const tops = Array.from({ length: cols + 1 }, (_, j) => top(-1 + (2 * j) / cols));
  faceGrid(c, AWf, rows, cols, (i, j) => [(tops[j] * i) / rows, -1 + (2 * j) / cols]);
}
/**
 * A stretch of the nose's surface as a fine grid, its points at (t, u) = at(i, j) for i up to rows,
 * j up to cols: red, the windows' surrounds' grey where the lamps' surrounds reach onto it, open where the
 * lamps are set in. Its points near those edges are moved onto them, except on its own edges (so
 * it meets the next stretch).
 */
function faceGrid(c: NoseCtx, AWf: AllegraFrame, rows: number, cols: number, at0: (i: number, j: number) => [number, number]): void {
  const { g, body, surf, normal } = c;
  const { y0, top: topAt, inner, outer, lamps } = lampLayout(c, AWf);
  const raw = Array.from({ length: rows + 1 }, (_, i) => Array.from({ length: cols + 1 }, (_, j) => at0(i, j)));
  const rawP = raw.map((row) => row.map(([t, u]) => surf(t, u)));
  const pos: number[] = [];
  const nrm: number[] = [];
  /** (t, u) moved so the surface there is at height y and |z| across (Newton's method, from where it was). */
  const onto = (t: number, u: number, y: number, z: number) => {
    const e = 1e-4;
    for (let k = 0; k < 6; k++) {
      const p = surf(t, u);
      const [dy, dz] = [y - p.y, Math.sign(u || 1) * z - p.z];
      if (Math.hypot(dy, dz) < 1e-5) break;
      const [pt, pu] = [surf(t + e, u), surf(t, u + e)];
      const [a, b, c2, d] = [(pt.y - p.y) / e, (pu.y - p.y) / e, (pt.z - p.z) / e, (pu.z - p.z) / e];
      const det = a * d - b * c2;
      if (!det) break;
      t = THREE.MathUtils.clamp(t + (d * dy - b * dz) / det, 0, 1);
      u = THREE.MathUtils.clamp(u + (a * dz - c2 * dy) / det, -1, 1);
    }
    return [t, u];
  };
  for (let i = 0; i <= rows; i++)
    for (let j = 0; j <= cols; j++) {
      let [t, u] = raw[i][j];
      // (a point near the edge of a lamp's hole or of a surround moved onto it, so the edges run
      // smooth rather than in steps of the grid: within half a cell of it; not on the grid's own edges)
      const p0 = rawP[i][j];
      const cell = 0.5 * Math.max(rawP[i][Math.min(cols, j + 1)].distanceTo(p0), rawP[i][Math.max(0, j - 1)].distanceTo(p0), rawP[Math.min(rows, i + 1)][j].distanceTo(p0), rawP[Math.max(0, i - 1)][j].distanceTo(p0));
      const [y, z] = [p0.y, Math.abs(p0.z)];
      // (on its top or bottom row, where it meets the next stretch level: only along that, across)
      const inside = i > 0 && i < rows && j > 0 && j < cols;
      const level = (i === 0 || i === rows) && j > 0 && j < cols;
      const near = inside && lamps.map((l) => ({ l, d: Math.hypot(y - l.y, z - l.z) - l.r })).find(({ d }) => Math.abs(d) < cell);
      if (near) {
        const { l } = near;
        const k = Math.hypot(y - l.y, z - l.z) || 1;
        [t, u] = onto(t, u, l.y + ((y - l.y) * l.r) / k, l.z + ((z - l.z) * l.r) / k);
      } else if ((inside || level) && z >= inner(y) - cell && z <= outer + cell) {
        const across = y >= y0 - cell && y <= topAt(z) + cell;
        const ys = level ? y : Math.abs(y - y0) < cell ? y0 : Math.abs(y - topAt(z)) < cell ? topAt(z) : y;
        const zs = across && Math.abs(z - inner(y)) < cell ? inner(y) : across && Math.abs(z - outer) < cell ? outer : z;
        if (ys !== y || zs !== z) [t, u] = onto(t, u, ys, zs);
      }
      const p = surf(t, u);
      const n = normal(t, u);
      pos.push(p.x, p.y, p.z);
      nrm.push(n.x, n.y, n.z);
    }
  const red: number[] = [];
  const black: number[] = [];
  const at = (k: number) => new THREE.Vector3(pos[3 * k], pos[3 * k + 1], pos[3 * k + 2]);
  // (wound to face out along the nose's normal, whichever way the grid runs: mirrored at a rear cab)
  const k0 = (rows >> 1) * (cols + 1) + (cols >> 1);
  const [c0, c1, c2] = [at(k0), at(k0 + 1), at(k0 + cols + 1)];
  const flip = c2.clone().sub(c0).cross(c1.clone().sub(c0)).dot(new THREE.Vector3(nrm[3 * k0], nrm[3 * k0 + 1], nrm[3 * k0 + 2])) < 0;
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const [a, b, d, e] = [i * (cols + 1) + j, i * (cols + 1) + j + 1, (i + 1) * (cols + 1) + j, (i + 1) * (cols + 1) + j + 1];
      const m = at(a).add(at(b)).add(at(d)).add(at(e)).multiplyScalar(0.25);
      // (each cell by its middle: in a lamp's hole, its surround, or the red)
      if (lamps.some((l) => Math.hypot(m.y - l.y, Math.abs(m.z) - l.z) < l.r)) continue;
      const list = m.y >= y0 && m.y <= topAt(Math.abs(m.z)) && Math.abs(m.z) >= inner(m.y) && Math.abs(m.z) <= outer ? black : red;
      list.push(...(flip ? [a, b, d, b, e, d] : [a, d, b, b, d, e]));
    }
  for (const [idx, material] of [[red, body], [black, mat(consist.desiro!.black, { roughness: 0.5 })]] as const) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setIndex(idx);
    g.add(mesh(geo, material));
  }
}
/**
 * The lower lamps (see lampLayout), set into the nose: each facing straight ahead, set back as far
 * as just touches the nose's curve (its face where the surface over its outline is furthest back),
 * black inside from there out to the surface.
 */
function allegraLamps(c: NoseCtx): void {
  const { g, o, dir } = c;
  const AWf = frames.get(c)!;
  const { lamps } = lampLayout(c, AWf);
  const black = mat(consist.desiro!.black, { roughness: 0.5, side: THREE.DoubleSide });
  const ahead = new THREE.Vector3(dir, 0, 0);
  /** How far forward the nose is (dir x) at height y, |z| across. */
  const surfaceX = (y: number, z: number) => {
    const [lo, hi] = bisect(0, 1, (u) => Math.abs(AWf.onN(u, y).z) < z, 40);
    return dir * AWf.onN((lo + hi) / 2, y).x;
  };
  const K = 32;
  for (const side of [-1, 1])
    for (const l of lamps) {
      const ring = Array.from({ length: K + 1 }, (_, k) => {
        const a = (2 * Math.PI * k) / K;
        const [y, z] = [l.y + l.r * Math.sin(a), l.z + l.r * Math.cos(a)];
        return { y, z, front: surfaceX(y, z) };
      });
      const face = Math.min(...ring.map((q) => q.front));
      // (its walls: from its face forward to the nose's surface, all round)
      const pos: number[] = [];
      for (let k = 1; k <= K; k++)
        for (const q of [ring[k - 1], ring[k]]) pos.push(dir * face, q.y, side * q.z, dir * q.front, q.y, side * q.z);
      const idx: number[] = [];
      for (let k = 0; k < K; k++) idx.push(4 * k, 4 * k + 1, 4 * k + 2, 4 * k + 1, 4 * k + 3, 4 * k + 2);
      const walls = new THREE.BufferGeometry();
      walls.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      walls.setIndex(idx);
      walls.computeVertexNormals();
      const wm = mesh(walls, black);
      wm.castShadow = false;
      g.add(wm);
      // (the lamp's face at that: lampOn stands its middle 3 cm out, 5 cm thick)
      lampOn(g, new THREE.Vector3(dir * (face - 0.055), l.y, side * l.z), ahead, l.r, l.head ? lampMaterial('white', o.frontOfTrain) : lampMaterial('red', o.rearOfTrain));
    }
}
function allegraExtras(c: NoseCtx): void {
  const { g, W, xF, dir, surf, normal, tAtY, gridMesh } = c;
  const L = consist.desiro!;
  const pane = desiroPane();
  const AW = frames.get(c)!;
  const CD = L.cabDoor!;
  // Cab side window: its border's top at the eaves, where its front edge starts (see allegraCDEF);
  // its bottom level with the passenger windows'
  const top = c.D.eaves - WIN_SURROUND;
  const bot = RAIL_TOP + L.win[0];
  const border = mat(L.black, { roughness: 0.5, side: THREE.DoubleSide, ...bias(3) });
  const paneD = mat(L.glass, { roughness: 0.15, metalness: 0.3, side: THREE.DoubleSide, ...bias(5) });
  // On the curved side of the nose, from the pillar beside the windscreen back to the flat side
  {
    // Its border's front edge runs along EF; the glass is 5 cm inside the border all round
    const NU = 64;
    const sideBand = (P: ReturnType<typeof allegraCDEF>[number], y0: number, y1: number, inset: number, out: number, m: THREE.Material) => {
      const sg = P.sgn;
      const rows = 24;
      // Per height: the arc length along the nose's level section from the flank (|u| = 1)
      // to each sampled |u|, and the front edge's arc position on it
      const rowAt = (yy: number) => {
        const us: number[] = [];
        const arc: number[] = [0];
        let prev = surf(tAtY(sg, yy), sg);
        us.push(1);
        let best = Infinity;
        let kb = 0;
        const target = P.at(yy);
        const dist = (uu: number) => surf(tAtY(sg * uu, yy), sg * uu).distanceToSquared(target);
        // Sampled evenly in angle, u = cos θ: near the flank the plan's quarter-ellipse
        // turns fast, and even steps in u would stretch the first one over many cm
        for (let k = 1; k <= NU; k++) {
          const uu = Math.cos(((k / NU) * Math.PI) / 2);
          const q = surf(tAtY(sg * uu, yy), sg * uu);
          arc.push(arc[k - 1] + q.distanceTo(prev));
          us.push(uu);
          prev = q;
          const d = q.distanceToSquared(target);
          if (d < best) {
            best = d;
            kb = k;
          }
        }
        // The nearest sample refined to the exact nearest point, so the edge is smooth
        let lo = us[Math.min(NU, kb + 1)];
        let hi = us[Math.max(0, kb - 1)];
        for (let it = 0; it < 40; it++) {
          const m1 = lo + (hi - lo) / 3;
          const m2 = hi - (hi - lo) / 3;
          if (dist(m1) < dist(m2)) hi = m2;
          else lo = m1;
        }
        const uf = (lo + hi) / 2;
        const kf = (Math.acos(THREE.MathUtils.clamp(uf, 0, 1)) / (Math.PI / 2)) * NU;
        const k0 = Math.min(NU - 1, Math.floor(kf));
        const frontArc = arc[k0] + (arc[k0 + 1] - arc[k0]) * (kf - k0);
        return { us, arc, frontArc };
      };
      const R = Array.from({ length: rows + 1 }, (_, i) => rowAt(y0 + ((y1 - y0) * i) / rows));
      const uFromArc = (r: (typeof R)[number], a: number) => {
        if (a <= 0) return 1;
        for (let k = 1; k < r.arc.length; k++)
          if (r.arc[k] >= a) return Math.cos((((k - 1 + (a - r.arc[k - 1]) / (r.arc[k] - r.arc[k - 1])) / NU) * Math.PI) / 2);
        return r.us[r.us.length - 1];
      };
      // The inset measured square to the front edge, so wider level where it leans
      const lean = (i: number) => {
        const i0 = Math.max(0, i - 1);
        const i1 = Math.min(rows, i + 1);
        return (R[i1].frontArc - R[i0].frontArc) / (((y1 - y0) * (i1 - i0)) / rows);
      };
      gridMesh(rows, 16, (a, b) => {
        const i = Math.round(a * rows);
        const yy = y0 + (y1 - y0) * a;
        const fa = Math.max(0, R[i].frontArc - inset * Math.sqrt(1 + lean(i) ** 2));
        // The back edge: the border's outside where the nose's curve starts (|u| = 1)
        const back = Math.min(inset, fa);
        const uu = sg * uFromArc(R[i], back + (fa - back) * (1 - b));
        const t = tAtY(uu, yy);
        return surf(t, uu).addScaledVector(normal(t, uu), out);
      }, m);
    };
    for (const P of allegraCDEF(c, AW)) {
      sideBand(P, bot - WIN_SURROUND, top + WIN_SURROUND, 0, 0.01, border);
      sideBand(P, bot, top, WIN_SURROUND, 0.014, paneD);
    }
  }
  const dx = xF - dir * CD.centre;
  const y0 = RAIL_TOP + CD.y[0];
  const y1 = RAIL_TOP + CD.y[1];
  seamedDoor(c, dx, CD.w, y0, y1, mat(0x3a0a0e, { roughness: 0.8 }));
  const handle = mat(0xd9dcdf, { metalness: 0.6, roughness: 0.35 });
  const [dw0, dw1] = CD.win.map((h) => RAIL_TOP + h);
  const add = flatOn(g, W / 2);
  for (const side of [-1, 1]) add(roundedRectGeo(CD.w - 0.2, dw1 - dw0, 0.06), pane, dx, (dw0 + dw1) / 2, side, 0.02);
  grabHandles(c, dx, CD.w, y0 + 1.0, 1.1, handle);
}
