import * as THREE from 'three';
import { letterFont, letterGeometry } from '../../wallLetters';
import { DEFAULT_LETTERING, stock } from '../../stock';
import { bias, bisect, box, flatOn, mat, mesh, meshFrom } from '../../util';
import type { Car, CarEnds, Panto, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { BAND_GLASS, RJ } from '../liveries';
import { dualLampMaterial, lampMaterial, lampOn, roundedRectGeo } from '../kit/parts';
import { addGangwaySurround } from '../kit/carriage';
import { addDbLogo, addFittedLetters, branded } from '../kit/lettering';
import { bogieInset, rankedUnits, UNIT_WHEEL_R, unitBody, unitRun, unitRunningGear, type UnitSpec } from '../kit/units';
import { buildNose, endSwivel, type NoseCtx, type NoseFrame, type NoseType, skirtFlankX } from '../kit/nose';
import { addUnitPantograph } from '../kit/pantograph';
import { C180, yAt } from './class180';
import { C165, gangway165, SECTION_165 } from './class165';

/**
 * The Class 387 Electrostar in Great Western's green: electric units of four cars (the cab cars
 * 20.39 m to the coupler's face, the middle cars 19.70 m), on the Class 165's section and in its
 * livery. Heights above the rails; lengths along a car from its end (at a cab, from the tip: the
 * gangway frame's and the coupler's face). Measured off a side diagram (30.4 px/m) and photos where
 * not published (unverified).
 */
const C387 = {
  /** The cars' lengths: a cab car's, tip to the middle of the gap at the gangway; a middle car's. */
  car: { cab: 20.39, middle: 19.7 },
  /**
   * The front's side profile down its middle, behind the gangway frame's face (`ahead` of the
   * front's foremost): upright from the body's bottom up to `mid`, then curving back over into the
   * roof's top in a quarter superellipse (`back` behind the foremost there, its power n); fitted to
   * the diagram's outline within 2 cm. Below the body, the skirt's front upright down to `upright`,
   * then curving back by `skirtBack` to its bottom.
   */
  ahead: 0.2,
  profile: { mid: 2.13, back: 0.464, n: 1.8 },
  skirt: { upright: 0.63, back: 0.2, bottom: 0.3, full: 1.16, end: 1.5 },
  /**
   * The windscreens: bottom and top (the orange line across the front along their tops); their black
   * border's width at the sides and top, and below. Their outer edges are where the front's corners
   * start curving back in plan: where the sides' orange line, carried down its 45° plane (see
   * stripe), meets the front at their top.
   */
  screen: { y: [1.92, 3.12], border: 0.03, bottomBorder: 0.08 },
  /** The yellow panels under the windscreens (their bottom, the radius of their lower outer corners), and the number on them (its capitals' middle and height). */
  panel: { bottom: 1.13, r: 0.2 },
  letters: { y: 1.74, cap: 0.1 },
  /** The lamps on each panel: their black housing (heights, from the middle out, corners' radius); the headlight outboard, the white and red lamp inboard (middles across, radii). */
  lamps: { y: 1.42, housing: { y: [1.28, 1.56], z: [0.6, 1.06], r: 0.1 }, head: { z: 0.93, r: 0.085 }, tail: { z: 0.71, r: 0.055 } },
  /** The marker light at the dome's top: its middle's height, its glass's radius, its housing's. */
  marker: { y: 3.68, r: 0.045, housing: 0.085 },
  /**
   * The gangway frame standing out from the front (its face the tip): its width, bottom and top, its
   * top corners' radius; the door's opening in it (bottom, top, width, top corners' radius), the
   * silver lip round that, and how far the yellow door is set back.
   */
  frame: { w: 0.9, y: [0.97, 3.37], r: 0.15, opening: { w: 0.7, y: [1.07, 3.27], r: 0.08 }, lip: 0.025, doorBack: 0.03, depth: 0.6 },
  /** The coupler's recess under the frame (half-width, top, corners' radius, its back behind the tip) and the coupler's middle. */
  recess: { z: 0.3, top: 0.97, r: 0.06, back: 0.5 },
  couplerY: 0.78,
  /** Where along a cab car, from the tip, the roof's grey starts (over the driver's door's front edge: green ahead of it). */
  greyFrom: 1.31,
  /**
   * The driver's door (middle from the tip, width, bottom, top), its window's glass (width, bottom,
   * top, how far towards the nose of the door's middle, its surround's border) and the bar across it (middle, depth); the
   * small window ahead of it (from the tip, bottom, top). The glass under half the door's width, its
   * surround about 60%, 5 px from the door's front seam and 7 px from its back on the diagram.
   */
  cabDoor: { mid: 1.78, w: 0.92, y: [1.11, 3.27], pane: { w: 0.43, y: [1.92, 2.97], ahead: 0.033, bar: 2.415, barH: 0.13, border: 0.065 } },
  cabWindow: { x: [0.86, 1.28], y: [2.5, 3.1] },
  /**
   * The passenger doors: middles in from the car's end (at a cab, from the tip), width, bottom,
   * top, the yellow strip along their bottom, the seam between the leaves; each leaf's window.
   */
  doorIn: { cab: 6.21, inner: 5.5 },
  door: { w: 1.6, y: [1.08, 3.3], sill: 0.05, seam: 0.02, pane: { w: 0.33, y: [1.94, 2.97], r: 0.08 } },
  /**
   * The side windows: the glass (bottom, top) and the black surround round each pair (bottom, top);
   * the surround's margin round the glass, the pillar between a pair's panes, the gap between two
   * surrounds; how far the surrounds keep from the doors, the body's end at a gangway and the
   * driver's door; at a cab the narrow pane's share of the pair beside the driver's door.
   */
  win: { y: [2.04, 2.87], surround: [1.93, 2.97], margin: 0.1, pillar: 0.16, gap: 0.08, fromDoor: 0.1, fromEnd: 0.5, fromCabDoor: 0.08, cabShare: 0.36, r: 0.05 },
  /** The white line along the sides (bottom, top): light green across the passenger doors. */
  stripe: [1.63, 1.69],
  /** The pantograph's well, full width: from and to (in from the car's end), its floor; the pantograph's base in from the end. */
  well: { from: 0.81, to: 3.98, floor: 3.48, base: 2.95 },
  /** The bogies: wheelbase, centres in from a car's end at a gangway and from the cab's tip. */
  wheelbase: 2.6, bogieIn: 2.6, endBogie: 3.32,
  frameGrey: 0x3d4043,
};

const S = SECTION_165.S;
const HW = C165.hw;
const hwAt = SECTION_165.hwAt;
/** The section's outline (see ukSection), its roof's arc divided evenly round; and where the grey roof and the well's floor are. */
const outline387 = () => {
  const a0 = Math.acos((S.yRoof - S.yO) / C165.roofR);
  const n = Math.ceil(a0 / THREE.MathUtils.degToRad(1.5));
  const arc = Array.from({ length: n - 1 }, (_, i) => yAt(S.yO + C165.roofR * Math.cos((a0 * (i + 1)) / n)));
  return SECTION_165.outline([yAt(C165.roofFrom), yAt(C387.well.floor), ...arc]);
};

/** How far behind the front's foremost the profile is at height h (see C387.profile). */
function faceBack(h: number): number {
  const { mid, back, n } = C387.profile;
  if (h <= mid) return 0;
  const sinA = Math.min(1, (h - mid) / (C165.top - mid)) ** (n / 2);
  return back * (1 - Math.sqrt(Math.max(0, 1 - sinA * sinA)) ** (2 / n));
}
/** How far the skirt's front is behind the front's foremost at height h, below the body. */
function skirtBack(h: number): number {
  const { upright, back, bottom } = C387.skirt;
  if (h >= upright) return 0;
  const v = Math.min(1, (upright - h) / (upright - bottom));
  return back * (1 - Math.sqrt(1 - v * v));
}
/** The nose's length: from the tip to where the profile reaches the roof's top. */
const NOSE = C387.ahead + C387.profile.back;
/** How far behind the profile, at the roof's top, the nose's flanks begin. */
const PLAN_ROUND = 0.1;

// The front in plan: flat across, its corners quarter circles round into the sides. Below the
// windscreens' top the flat part is a fixed share of the width (so their edges, on it, are columns);
// above, the corners keep their radius there as the section narrows over the roof (less near the
// crown, where the nose's flanks begin close behind its profile).
const [l0, l1] = C165.line.map(yAt);
const yW = yAt(C387.screen.y[1]);
/** Where (u) the windscreens' outer edges are: where the sides' orange line meets the front, coming down its 45° plane. */
const uC = (hwAt(l0) - (l0 - yW)) / hwAt(yW);
const R0 = (1 - uC) * hwAt(yW);
/** The corners' radius in plan at height y. */
function cornerR(y: number): number {
  const hw = hwAt(y);
  if (y <= yW) return (1 - uC) * hw;
  const room = NOSE + PLAN_ROUND - 0.01 - C387.ahead - faceBack(y - yAt(0));
  return Math.max(0.005, Math.min(R0, hw, room));
}
/** How far the front is set back in plan at u across, at height y. */
function setback387(u: number, y: number): number {
  const hw = hwAt(y);
  const r = cornerR(y);
  const f = hw - r;
  const z = Math.abs(u) * hw;
  if (z <= f) return 0;
  const d = Math.min(r, z - f);
  return r - Math.sqrt(r * r - d * d);
}
const planDepth387 = (y: number) => Math.max(0.005, cornerR(y));
const plan387 = (u: number, y: number) => setback387(u, y) / planDepth387(y);

/** The gangways' surrounds between cars: as the Class 165's. */
const gangway = gangway165;

const C387_SPEC: UnitSpec = {
  dim: { bodyBottom: yAt(C165.bottom), eaves: yAt(S.yRoof), roofRise: C165.top - S.yRoof, planRound: PLAN_ROUND, nose: NOSE, jointGap: 0.43, width: 2 * HW },
  cabExtra: C387.car.cab - C387.car.middle,
  endBogie: C387.endBogie,
};

interface Door { x: number; w: number; driver: boolean }
/** A window surround from x0 to x1, its panes. */
interface WinGroup { x0: number; x1: number; panes: [number, number][] }
/**
 * A car's side: its doors (two passenger doors, and the driver's at a cab), its windows (pairs in a
 * black surround: one pair from each end to the nearer door, two between the doors), where the
 * white line runs, its gaps (for the logos) at the end spans' middles.
 */
function c387Layout(c: CarEnds): { doors: Door[]; groups: WinGroup[]; middle: [number, number]; ends: [number, number][]; line: [number, number]; logos: number[] } {
  const [xa, xb] = unitBody(c);
  const tip = c.len / 2;
  const D = C387.door;
  const W = C387.win;
  const keep = D.w / 2 + W.fromDoor;
  const doors: Door[] = [];
  const ends = ([-1, 1] as const).map((e) => {
    const cab = e > 0 ? c.cabFront : c.cabRear;
    const xp = e * (tip - (cab ? C387.doorIn.cab : C387.doorIn.inner));
    let outer: number;
    let lineEnd: number;
    if (cab) {
      const cd = C387.cabDoor;
      const xd = e * (tip - cd.mid);
      doors.push({ x: xd, w: cd.w, driver: true });
      outer = xd - e * (cd.w / 2 + W.fromCabDoor);
      lineEnd = xd + (e * cd.w) / 2;
    } else {
      outer = (e > 0 ? xb : xa) - e * W.fromEnd;
      lineEnd = e > 0 ? xb : xa;
    }
    return { e, cab, xp, outer, lineEnd };
  });
  const span = (e: number, xp: number, outer: number): [number, number] => (e < 0 ? [outer, xp - keep] : [xp + keep, outer]);
  let spans: { s: [number, number]; cab: number }[];
  let middle: [number, number] = [0, 0];
  // (too short for a door near each end with room between: one door in the middle instead)
  if (ends[1].xp - ends[0].xp < 2 * keep + 2) {
    doors.push({ x: 0, w: D.w, driver: false });
    spans = ends.map(({ e, cab, outer }) => ({ s: span(e, 0, outer), cab: cab ? e : 0 }));
  } else {
    for (const { xp } of ends) doors.push({ x: xp, w: D.w, driver: false });
    middle = [ends[0].xp + keep, ends[1].xp - keep];
    spans = [...ends.map(({ e, cab, xp, outer }) => ({ s: span(e, xp, outer), cab: cab ? e : 0 })), { s: middle, cab: 0 }];
  }
  const groups = spans.flatMap(({ s, cab }) => windowGroups(s[0], s[1], cab));
  doors.sort((p, q) => p.x - q.x);
  const endSpans = spans.slice(0, 2).map(({ s }) => s);
  return { doors, groups, middle, ends: endSpans, line: [ends[0].lineEnd, ends[1].lineEnd], logos: endSpans.map(([p, q]) => (p + q) / 2) };
}

/** The window surrounds from a to b: two panes in each, as many as fit (beside a driver's door on side `cab`, a narrow pane nearer it). */
function windowGroups(a: number, b: number, cab: number): WinGroup[] {
  const W = C387.win;
  const len = b - a;
  const n = Math.floor((len + W.gap) / 3.0);
  if (n === 0) return len < 1 ? [] : [{ x0: a, x1: b, panes: [[a + W.margin, b - W.margin]] }];
  const gw = (len - (n - 1) * W.gap) / n;
  return Array.from({ length: n }, (_, i) => {
    const x0 = a + i * (gw + W.gap);
    const x1 = x0 + gw;
    const [p0, p1] = [x0 + W.margin, x1 - W.margin];
    const glass = p1 - p0 - W.pillar;
    const first = glass * (cab > 0 ? 1 - W.cabShare : cab < 0 ? W.cabShare : 0.5);
    return { x0, x1, panes: [[p0, p0 + first], [p0 + first + W.pillar, p1]] };
  });
}

/** A Class 387 car: green, its roof grey (green over the cab), grey double doors, a white line along it, the orange line along its top; a pantograph in a well. */
function make387Car(c: UnitCar, index: number): Car {
  const D = consist.dim;
  const g = new THREE.Group();
  const onSide = flatOn(g, HW);
  const green = mat(C165.green, { roughness: 0.4 });
  const roof = mat(C165.roof, { roughness: 0.7 });
  const glass = mat(BAND_GLASS, { roughness: 0.15, metalness: 0.2, ...bias(4) });
  const dark = mat(C165.under, { roughness: 0.8 });
  const [xa, xb] = unitBody(c);
  const pr = D.planRound!;
  // (at a cab, on to where the nose's flanks begin)
  const sa = c.cabRear ? xa + pr - 0.005 : xa;
  const sb = c.cabFront ? xb - pr + 0.005 : xb;

  // The body: green up to the grey roof; the roof green over the cab, and dropping to a flat floor in the pantograph's well
  const pts = outline387();
  const near = (y: number) => pts.findIndex(([, py]) => Math.abs(py - y) < 1e-9);
  const i0 = near(yAt(C165.roofFrom));
  const i1 = pts.length - 1 - i0;
  const iF = near(yAt(C387.well.floor));
  const iF1 = pts.length - 1 - iF;
  const yFloor = yAt(C387.well.floor);
  const sweep = (x0: number, x1: number, j0: number, j1: number, m: THREE.Material) => {
    const pos: number[] = [];
    const idx: number[] = [];
    const n = j1 - j0 + 1;
    for (const x of [x0, x1]) for (let j = j0; j <= j1; j++) pos.push(x, pts[j][1], pts[j][0]);
    for (let j = 0; j < n - 1; j++) idx.push(j, n + j, n + j + 1, j, n + j + 1, j + 1);
    g.add(meshFrom(pos, idx, m, true));
  };
  const wells: [number, number][] = [];
  const W = C387.well;
  if (c.pantoRear) wells.push([-c.len / 2 + W.from, -c.len / 2 + W.to]);
  if (c.pantoFront) wells.push([c.len / 2 - W.to, c.len / 2 - W.from]);
  const greys: [number, number] = [c.cabRear ? -c.len / 2 + C387.greyFrom : -Infinity, c.cabFront ? c.len / 2 - C387.greyFrom : Infinity];
  const xs = [...new Set([sa, sb, ...greys, ...wells.flat()].filter((x) => x >= sa && x <= sb))].sort((p, q) => p - q);
  const roofWall = mat(C165.roof, { roughness: 0.7, side: THREE.DoubleSide });
  const wallShape = new THREE.Shape(pts.slice(iF, iF1 + 1).map(([z, y]) => new THREE.Vector2(z, y)));
  for (let k = 1; k < xs.length; k++) {
    const [x0, x1] = [xs[k - 1], xs[k]];
    const m = (x0 + x1) / 2;
    sweep(x0, x1, 0, i0, green);
    sweep(x0, x1, i1, pts.length - 1, green);
    const top = m < greys[0] || m > greys[1] ? green : roof;
    if (!wells.some(([p, q]) => m > p && m < q)) {
      sweep(x0, x1, i0, i1, top);
      continue;
    }
    // (in the well: the roof up to the floor each side, the floor across between)
    sweep(x0, x1, i0, iF, roof);
    sweep(x0, x1, iF1, i1, roof);
    const zf = pts[iF][0];
    g.add(meshFrom([x0, yFloor, zf, x1, yFloor, zf, x1, yFloor, -zf, x0, yFloor, -zf], [0, 1, 2, 0, 2, 3], roofWall));
  }
  // (the well's ends: the roof's section above the floor, upright)
  for (const x of wells.flat()) {
    const wall = mesh(new THREE.ShapeGeometry(wallShape).rotateY(Math.PI / 2), roofWall, x, 0, 0);
    wall.castShadow = false;
    g.add(wall);
  }
  g.add(box(sb - sa, 0.02, 2 * hwAt(D.bodyBottom), dark, (sa + sb) / 2, D.bodyBottom + 0.01, 0));
  // (its ends at the gangways closed, in grey as the Railjet's)
  const endShape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  for (const [cab, x, e] of [[c.cabFront, sb, 1], [c.cabRear, sa, -1]] as const) {
    if (cab) continue;
    const geo = new THREE.ShapeGeometry(endShape).rotateY(e > 0 ? Math.PI / 2 : -Math.PI / 2);
    g.add(mesh(geo, mat(RJ.anthracite, { roughness: 0.6 }), x, 0, 0));
    addGangwaySurround(g, x, e, gangway(), mat(C165.roof, { roughness: 0.6 }), glass);
  }

  /** A panel on a side from x0 to x1, y0 to y1, standing `out` from it, its corners rounded by r: bent to the section. */
  const panel = (x0: number, x1: number, y0: number, y1: number, m: THREE.Material, side: number, out: number, r = 0) => {
    const geo = r ? roundedRectGeo(x1 - x0, y1 - y0, r, 6) : new THREE.PlaneGeometry(x1 - x0, y1 - y0, 1, Math.max(1, Math.ceil((y1 - y0) / 0.03)));
    const yc = (y0 + y1) / 2;
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, hwAt(yc + p.getY(i)) - HW);
    geo.computeVertexNormals();
    onSide(geo, m, (x0 + x1) / 2, yc, side, out);
  };

  // The underframe: a box inboard of each bogie, its sides sloping in to its bottom; the steps under the doors
  const single = c387Single(c);
  const clear = (single ? 0 : C387.wheelbase / 2) + UNIT_WHEEL_R + 0.2;
  const [u0, u1] = [-c.len / 2 + bogieInset(c, false) + clear, c.len / 2 - bogieInset(c, true) - clear];
  const underTop = D.bodyBottom;
  const yB = yAt(C165.underBottom);
  const zTop = hwAt(underTop) - 0.2;
  const section = new THREE.Shape([new THREE.Vector2(-zTop, underTop), new THREE.Vector2(zTop, underTop), new THREE.Vector2(zTop - C165.underSlope, yB), new THREE.Vector2(-zTop + C165.underSlope, yB)]);
  const len = 0.4 * (u1 - u0);
  if (len > 0.5) {
    for (const x0 of [u0, u1 - len]) {
      const geo = new THREE.ExtrudeGeometry(section, { depth: len, bevelEnabled: false }).rotateY(Math.PI / 2);
      g.add(mesh(geo, dark, x0, 0, 0));
    }
  }
  const L = c387Layout(c);
  const stepMat = mat(C180.step, { roughness: 0.7 });
  const [zIn, zOut] = [hwAt(D.bodyBottom) - 0.05, HW - 0.03];
  for (const d of L.doors) for (const side of [-1, 1]) g.add(box(d.w, C165.stepH, zOut - zIn, stepMat, d.x, yAt(d.driver ? C387.cabDoor.y[0] : C387.door.y[0] - C387.door.sill) - C165.stepH / 2, (side * (zIn + zOut)) / 2));

  const Wn = C387.win;
  const [w0, w1] = Wn.y.map(yAt);
  const [f0, f1] = Wn.surround.map(yAt);
  const B = C165.winBorder;
  const frame = mat(0x111214, { roughness: 0.5, ...bias(3) });
  const doorMat = mat(C165.doorGrey, { roughness: 0.45, metalness: 0.2, ...bias(2) });
  const seam = mat(0x06120d, { roughness: 0.6, ...bias(3) });
  const orange = mat(C165.orange, { roughness: 0.45, ...bias(2) });
  const white = mat(C165.white, { roughness: 0.45, ...bias(2) });
  const doorGreen = mat(C165.doorGreen, { roughness: 0.45, ...bias(4) });
  const sill = mat(C165.yellow, { roughness: 0.45, ...bias(4) });
  const [s0, s1] = C387.stripe.map(yAt);
  // (the white line's pieces: from end to end, less the passenger doors and the logos' gaps; across the driver's door too)
  const cuts: [number, number][] = [...L.doors.filter((d) => !d.driver).map((d): [number, number] => [d.x - d.w / 2, d.x + d.w / 2]), ...L.logos.map((x): [number, number] => [x - C165.gap / 2, x + C165.gap / 2])].sort((p, q) => p[0] - q[0]);
  const pieces: [number, number][] = [];
  let from = L.line[0];
  for (const [p, q] of cuts) {
    if (p > from) pieces.push([from, Math.min(p, L.line[1])]);
    from = Math.max(from, q);
  }
  if (L.line[1] > from) pieces.push([from, L.line[1]]);
  for (const side of [-1, 1]) {
    // The orange line along the top, the white line along the side
    panel(sa, sb, l0, l1, orange, side, 0.004);
    for (const [p, q] of pieces) panel(p, q, s0, s1, white, side, 0.004);
    for (const d of L.doors) {
      const [x0, x1] = [d.x - d.w / 2, d.x + d.w / 2];
      if (!d.driver) {
        // A passenger door: grey, flush, the seam between its leaves; each leaf's tall window; the line across it in light green; a yellow strip along its bottom
        const [d0, d1] = C387.door.y.map(yAt);
        panel(x0, x1, d0, d1, doorMat, side, 0.006);
        panel(x0, x1, d0 - C387.door.sill, d0, sill, side, 0.006);
        const s = C387.door.seam;
        panel(d.x - s / 2, d.x + s / 2, d0, d1, seam, side, 0.008);
        const P = C387.door.pane;
        const [p0, p1] = P.y.map(yAt);
        for (const e of [-1, 1]) {
          const xm = d.x + (e * d.w) / 4;
          panel(xm - P.w / 2 - B, xm + P.w / 2 + B, p0 - B, p1 + B, frame, side, 0.009, P.r + B);
          panel(xm - P.w / 2, xm + P.w / 2, p0, p1, glass, side, 0.011, P.r);
        }
        panel(x0, x1, s0, s1, doorGreen, side, 0.01);
        continue;
      }
      // The driver's door: green, outlined by its seams, its window up top with a bar across
      const [d0, d1] = C387.cabDoor.y.map(yAt);
      const s = 0.02;
      panel(x0, x0 + s, d0, d1, seam, side, 0.006);
      panel(x1 - s, x1, d0, d1, seam, side, 0.006);
      panel(x0, x1, d1 - s, d1, seam, side, 0.006);
      panel(x0, x1, d0, d0 + s, seam, side, 0.006);
      const P = C387.cabDoor.pane;
      // (a little towards the nose: the front cab's at +x, the rear's at −x)
      const px = d.x + Math.sign(d.x) * P.ahead;
      panel(px - P.w / 2 - P.border, px + P.w / 2 + P.border, yAt(P.y[0]) - P.border, yAt(P.y[1]) + P.border, frame, side, 0.009, 0.06 + P.border);
      panel(px - P.w / 2, px + P.w / 2, yAt(P.y[0]), yAt(P.y[1]), glass, side, 0.012, 0.06);
      panel(px - P.w / 2, px + P.w / 2, yAt(P.bar) - P.barH / 2, yAt(P.bar) + P.barH / 2, frame, side, 0.014);
    }
    // The small window ahead of the driver's door
    for (const [cab, e] of [[c.cabFront, 1], [c.cabRear, -1]] as const) {
      if (!cab) continue;
      const [a, b] = C387.cabWindow.x.map((x) => e * (c.len / 2 - x)).sort((p, q) => p - q);
      const [y0, y1] = C387.cabWindow.y.map(yAt);
      panel(a, b, y0, y1, frame, side, 0.01, 0.06);
      panel(a + 0.04, b - 0.04, y0 + 0.04, y1 - 0.04, glass, side, 0.012, 0.04);
    }
    // The windows: each pair in its black surround
    for (const w of L.groups) {
      panel(w.x0, w.x1, f0, f1, frame, side, 0.01, Wn.r + 0.05);
      for (const [p, q] of w.panes) panel(p, q, w0, w1, glass, side, 0.012, Wn.r);
    }
  }

  // The logo in each gap in the white line, the green showing through
  const n = (side: number, y: number) => {
    const h = 1e-3;
    return new THREE.Vector3(0, -(hwAt(y + h) - hwAt(y - h)) / (2 * h), side).normalize();
  };
  const logoY = (s0 + s1) / 2;
  for (const x of L.logos) for (const side of [-1, 1]) addDbLogo(g, new THREE.Vector3(x, logoY, side * (hwAt(logoY) + 0.008)), n(side, logoY), C165.logoH, C165.logoW, true);
  // The lettering under the middle windows, just below the white line: centred under each of the two
  // surrounds there where it fits under each as it is; else once, in the middle
  const textMid = s0 - 0.05 - 0.13 / 2;
  const letters = { cap: 0.13, minCap: 0.07, tracking: 0.1, mid: textMid, z: hwAt(textMid) + 0.01, m: mat(0xffffff, { roughness: 0.5 }) };
  const [ma, mb] = L.middle;
  const mid = L.groups.filter((w) => w.x0 >= ma - 1e-6 && w.x1 <= mb + 1e-6);
  if (mid.length) {
    branded(g, (bg) => {
      const geo = letterGeometry(letterFont(), stock.lettering, { capHeight: letters.cap, depth: 0.004, tracking: letters.tracking, maxWidth: Infinity });
      if (!geo) return;
      geo.computeBoundingBox();
      const w = geo.boundingBox!.max.x - geo.boundingBox!.min.x;
      geo.dispose();
      const margin = 0.15;
      const room = Math.min(...mid.map((m) => m.x1 - m.x0)) - 2 * margin;
      if (mid.length > 1 && w <= room) for (const m of mid) addFittedLetters(bg, m.x0 + margin, m.x1 - margin, letters);
      else addFittedLetters(bg, ma + margin, mb - margin, letters);
    });
  }

  // The pantograph, in its well: its arm folding towards the car's end
  const base = c.len / 2 - W.base;
  if (c.pantoRear) addUnitPantograph(g, -base, -1, c.pantoRear === 'raised', yFloor, C165.roof);
  if (c.pantoFront) addUnitPantograph(g, base, 1, c.pantoFront === 'raised', yFloor, C165.roof);

  if (c.cabFront) buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false, bogieIn: bogieInset(c, true), single });
  if (c.cabRear) buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index), bogieIn: bogieInset(c, false), single });
  return unitRunningGear(g, c, dark);
}

/** A bogie's centre in from the car's end at its usual place, at most leaving a little of the car between. */
function c387BogieIn(c: CarEnds, front: boolean): number {
  return Math.min((front ? c.cabFront : c.cabRear) ? consist.endBogie : C387.bogieIn, c.len / 2 - 1.6);
}
/** Whether a car is too short for two bogies clear of each other: then it runs on a single axle at each end. */
function c387Single(c: CarEnds): boolean {
  return c.len - c387BogieIn(c, true) - c387BogieIn(c, false) < C387.wheelbase + 1.4;
}
/** A bogie's (or single axle's) centre in from the car's end. */
function c387Inset(c: CarEnds, front: boolean): number {
  if (c387Single(c)) return Math.max((front ? c.cabFront : c.cabRear) ? 1.8 : 1.2, c.len * 0.22);
  return c387BogieIn(c, front);
}

/** The front's profile down its middle (see C387.profile): from the body's bottom up to where it starts curving back, then round over to the roof's top. */
class C387Profile extends THREE.Curve<THREE.Vector2> {
  /** The share of t below where it starts curving back (about its share of the length). */
  private k = 0.45;
  constructor(
    private xF: number,
    private dir: number,
  ) {
    super();
  }
  getPoint(t: number, target = new THREE.Vector2()): THREE.Vector2 {
    const { mid, back, n } = C387.profile;
    let s: number;
    let h: number;
    if (t < this.k) {
      h = C165.bottom + ((mid - C165.bottom) * t) / this.k;
      s = 0;
    } else {
      const a = ((Math.PI / 2) * (t - this.k)) / (1 - this.k);
      const e = 2 / n;
      s = back * (1 - Math.cos(a) ** e);
      h = mid + (C165.top - mid) * Math.sin(a) ** e;
    }
    return target.set(this.xF - this.dir * (C387.ahead + s), yAt(h));
  }
}
const c387Profile = (f: NoseFrame) => new C387Profile(f.xF, f.dir);

/**
 * The columns' spacing across the front, measured round it at the windscreens' middle height (at
 * points packed ever closer towards the sides, where the corners turn): where the share s of the way
 * from u0 to u1 lies; how many columns a piece needs (as many as 96 across the whole front would give it).
 */
const frontArc = (() => {
  const y = yAt(2.5);
  const N = 2000;
  const uAt = Float64Array.from({ length: N + 1 }, (_, i) => 1 - (1 - i / N) ** 4);
  const arc = new Float64Array(N + 1);
  for (let i = 1; i <= N; i++) arc[i] = arc[i - 1] + Math.hypot((uAt[i] - uAt[i - 1]) * hwAt(y), setback387(uAt[i], y) - setback387(uAt[i - 1], y));
  const total = arc[N];
  const find = (tab: Float64Array, v: number): [number, number] => {
    let [lo, hi] = [0, N];
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (tab[m] <= v) lo = m;
      else hi = m;
    }
    return [lo, Math.min(1, Math.max(0, (v - tab[lo]) / (tab[hi] - tab[lo] || 1)))];
  };
  const around = (u: number) => {
    const [i, f] = find(uAt, Math.min(1, Math.abs(u)));
    return Math.sign(u) * ((arc[i] + (arc[i + 1] - arc[i]) * f) / total);
  };
  const back = (v: number) => {
    const [i, f] = find(arc, Math.min(1, Math.abs(v)) * total);
    return Math.sign(v) * (uAt[i] + (uAt[i + 1] - uAt[i]) * f);
  };
  const spacing = (u0: number, u1: number, s: number) => back(around(u0) + (around(u1) - around(u0)) * s);
  const cols = (u0: number, u1: number) => Math.max(4, Math.ceil(96 * Math.abs(around(u1) - around(u0))));
  return { spacing, cols };
})();

/** Where the column at u crosses the sides' orange line's plane through its edge at height l: through that edge all along the car, and 1 m lower 1 m in towards the middle (memoised). */
function stripePlane(c: NoseCtx): (u: number, l: number) => number {
  const yMax = yAt(C165.top);
  const lean = (u: number, y: number, l: number) => y + hwAt(l) - Math.abs(u) * hwAt(y);
  const memo = new Map<string, number>();
  return (u, l) => {
    const key = `${u}:${l}`;
    let y = memo.get(key);
    if (y === undefined) {
      y = lean(u, c.bb, l) >= l ? c.bb : bisect(c.bb, yMax, (h) => lean(u, h, l) < l)[1];
      memo.set(key, y);
    }
    return y;
  };
}

/**
 * The yellow's top above the orange line across the front, on the column at u: following the dome's
 * outline seen from ahead, as far in from it as the windscreens' edges are from the sides (none on
 * columns outside them; the line's top where it doesn't reach above it).
 */
function yellowTopper(lineTop: number): (u: number) => number {
  const ring = SECTION_165.outline([]).filter(([, y]) => y >= lineTop - 0.3);
  const dist = (z: number, y: number) => {
    let best = Infinity;
    for (let i = 1; i < ring.length; i++) {
      const [az, ay] = ring[i - 1];
      const [bz, by] = ring[i];
      const [dz, dy] = [bz - az, by - ay];
      const k = Math.max(0, Math.min(1, ((z - az) * dz + (y - ay) * dy) / (dz * dz + dy * dy || 1)));
      best = Math.min(best, Math.hypot(z - az - k * dz, y - ay - k * dy));
    }
    return best;
  };
  const inside = (u: number, y: number) => dist(u * hwAt(y), y) >= R0;
  const memo = new Map<number, number>();
  return (u) => {
    let y = memo.get(u);
    if (y === undefined) {
      y = Math.abs(u) > uC + 1e-9 || !inside(u, lineTop) ? lineTop : bisect(lineTop, yAt(C165.top), (h) => inside(u, h), 30)[0];
      memo.set(u, y);
    }
    return y;
  };
}

/**
 * The lamps' housing on each panel, seen from ahead: a rounded rectangle (see C387.lamps), each
 * column of the front u across crossing it from `below(u)` to `above(u)` (heights); `u`, where its sides are.
 */
function lampHousing(): { u: [number, number]; below: (u: number) => number; above: (u: number) => number } {
  const H = C387.lamps.housing;
  const yl = yAt((H.y[0] + H.y[1]) / 2);
  const [y0, y1] = H.y.map(yAt);
  const [z0, z1] = H.z;
  const r = H.r;
  const into = (u: number) => {
    const z = Math.abs(u) * hwAt(yl);
    const d = Math.min(r, Math.max(0, z0 + r - z, z - (z1 - r)));
    return r - Math.sqrt(Math.max(0, r * r - d * d));
  };
  return { u: [z0 / hwAt(yl), z1 / hwAt(yl)], below: (u) => y0 + into(u), above: (u) => y1 - into(u) };
}

/**
 * The nose's own surface, in its colours: across the front (between the windscreens' outer edges)
 * green up to the yellow panels (their lower outer corners rounded), the windscreens' black, the
 * orange line along their tops, yellow above it to the dome's green; round the corners green, the
 * sides' orange line carried down its 45° plane to meet the front's. The lamps' black housings on the panels.
 */
function c387Surface(c: NoseCtx): { roofCut: (z: number) => number } {
  const { patch, tAtY } = c;
  const { spacing } = frontArc;
  const stripe = stripePlane(c);
  // (the yellow, black and orange across the front drawn nearer than they lie, so where the corners'
  // green reaches under them at their edges they win)
  const yellow = mat(C165.yellow, { roughness: 0.45, ...bias(2) });
  const black = mat(C165.black, { roughness: 0.6, ...bias(2) });
  const orange = mat(C165.orange, { roughness: 0.45, ...bias(2) });
  const cornerOrange = mat(C165.orange, { roughness: 0.45, ...bias(1) });
  const green = mat(C165.green, { roughness: 0.4 });
  const at = (y: (u: number) => number) => (u: number) => tAtY(u, y(u));
  const atY = (y: number) => (u: number) => tAtY(u, y);
  // The orange line across the front: from the windscreens' tops up to where the sides' line's top meets it
  const lineTop = stripe(uC, l1);
  const yellowTop = yellowTopper(lineTop);
  // The panels' bottom, their lower outer corners rounded (seen from ahead)
  const P = C387.panel;
  const yp = yAt(P.bottom);
  const zC = uC * hwAt(yp + P.r);
  const panelBottom = (u: number) => {
    const d = Math.max(0, Math.abs(u) * hwAt(yp + P.r) - (zC - P.r));
    return yp + P.r - Math.sqrt(Math.max(0, P.r * P.r - Math.min(P.r, d) ** 2));
  };
  const [sb0] = C387.screen.y.map(yAt);
  // (a column where the yellow's top edge meets the line's, so the meeting is sharp)
  const meet = bisect(0, uC, (u) => yellowTop(u) > lineTop + 1e-6, 40)[0];
  const H = lampHousing();
  const cuts = [-1, -uC, -meet, ...H.u.map((u) => -u), ...H.u, meet, uC, 1].sort((p, q) => p - q);
  const OVER = 0.002;
  for (let k = 1; k < cuts.length; k++) {
    const m = (cuts[k - 1] + cuts[k]) / 2;
    const front = Math.abs(m) < uC;
    // (the front's own pieces stop at its edges; the corners' reach under them)
    const [a, b] = [front && cuts[k - 1] === -uC ? -uC : Math.max(-1, cuts[k - 1] - OVER), front && cuts[k] === uC ? uC : Math.min(1, cuts[k] + OVER)];
    const n = frontArc.cols(a, b);
    if (!front) {
      patch(() => 0, at((u) => stripe(u, l0)), a, b, 0, green, spacing, n);
      patch(at((u) => stripe(u, l0)), at((u) => stripe(u, l1)), a, b, 0, cornerOrange, spacing, n);
      patch(at((u) => stripe(u, l1)), () => 1, a, b, 0, green, spacing, n);
      continue;
    }
    patch(() => 0, at(panelBottom), a, b, 0, green, spacing, n);
    patch(at(panelBottom), atY(sb0), a, b, 0, yellow, spacing, n);
    patch(atY(sb0), atY(yW), a, b, 0, black, spacing, n);
    patch(atY(yW), atY(lineTop), a, b, 0, orange, spacing, n);
    patch(atY(lineTop), at(yellowTop), a, b, 0, yellow, spacing, n);
    patch(at(yellowTop), () => 1, a, b, 0, green, spacing, n);
  }
  // The windscreens' glass in the black, and the lamps' housings on the panels
  const screen = mat(C165.screen, { roughness: 0.08, metalness: 0.5 });
  const Sc = C387.screen;
  const bu = Sc.border / hwAt(yAt(2.5));
  patch(atY(sb0 + Sc.bottomBorder), atY(yW - Sc.border), -(uC - bu), uC - bu, 0.011, screen, spacing, frontArc.cols(-uC, uC));
  const housing = mat(C165.black, { roughness: 0.6, ...bias(3) });
  for (const e of [-1, 1]) {
    const [a, b] = (e > 0 ? H.u : [-H.u[1], -H.u[0]]) as [number, number];
    patch(at(H.below), at(H.above), a, b, 0.003, housing, spacing, frontArc.cols(a, b));
  }
  return { roofCut: () => 0 };
}

/**
 * The front's fittings: the gangway frame standing out to the tip (dark grey, the silver lip round
 * its opening, the yellow door set back in it), the marker light at the dome's top, and the sides'
 * orange line carried along the flanks to the body.
 */
function c387Front(c: NoseCtx): void {
  const { g, dir, xF, surf, tAtY, normal, o } = c;
  const F = C387.frame;
  /** A rounded-topped outline (across, height) half hw wide from y0 to y1, its top corners' radius r. */
  const outline = (p: THREE.Path, hw: number, y0: number, y1: number, r: number) => {
    p.moveTo(-hw, y0);
    p.lineTo(hw, y0);
    p.lineTo(hw, y1 - r);
    p.absarc(hw - r, y1 - r, r, 0, Math.PI / 2, false);
    p.lineTo(-hw + r, y1);
    p.absarc(-hw + r, y1 - r, r, Math.PI / 2, Math.PI, false);
    p.lineTo(-hw, y0);
    return p;
  };
  const O = F.opening;
  const shape = outline(new THREE.Shape(), F.w / 2, yAt(F.y[0]), yAt(F.y[1]), F.r) as THREE.Shape;
  shape.holes.push(outline(new THREE.Path(), O.w / 2, yAt(O.y[0]), yAt(O.y[1]), O.r));
  // (drawn across, extruded along: turned so its front face lies on the tip, its back buried in the nose)
  const place = (geo: THREE.BufferGeometry, x: number) => geo.rotateY((dir * Math.PI) / 2).translate(x, 0, 0);
  const frameGeo = new THREE.ExtrudeGeometry(shape, { depth: F.depth, bevelEnabled: false, curveSegments: 8 });
  // (the frame, its lip and door turning to meet a coupled unit's flush on a curve)
  const face = endSwivel(g, xF);
  face.add(mesh(place(frameGeo, xF - dir * F.depth), mat(C387.frameGrey, { roughness: 0.6 })));
  const lip = outline(new THREE.Shape(), O.w / 2 + F.lip, yAt(O.y[0]) - F.lip, yAt(O.y[1]) + F.lip, O.r + F.lip) as THREE.Shape;
  lip.holes.push(outline(new THREE.Path(), O.w / 2, yAt(O.y[0]), yAt(O.y[1]), O.r));
  const lipM = mesh(place(new THREE.ShapeGeometry(lip, 8), xF + dir * 0.001), mat(C165.silver, { roughness: 0.35, metalness: 0.5 }));
  lipM.castShadow = false;
  face.add(lipM);
  const door = outline(new THREE.Shape(), O.w / 2, yAt(O.y[0]), yAt(O.y[1]), O.r) as THREE.Shape;
  // (neither casting nor taking shadows: set in the frame's opening, it would be shaded in stripes)
  const doorM = mesh(place(new THREE.ShapeGeometry(door, 8), xF - dir * F.doorBack), mat(C165.yellow, { roughness: 0.45 }));
  doorM.castShadow = doorM.receiveShadow = false;
  face.add(doorM);

  // The marker light in its dark housing at the dome's top
  const M = C387.marker;
  const t = tAtY(0, yAt(M.y));
  const p = surf(t, 0);
  const nrm = normal(t, 0);
  lampOn(g, p.clone().addScaledVector(nrm, -0.02), nrm, M.housing, mat(0x1a1c1e, { roughness: 0.5 }));
  lampOn(g, p, nrm, M.r, lampMaterial('white', o.frontOfTrain));

  // The orange line carried back along the flanks to the body: as far off the surface as the body's
  // where it meets it, easing onto it where the nose's begins (drawn nearer there, to win over the green)
  const flankOrange = mat(C165.orange, { roughness: 0.45, ...bias(1) });
  for (const e of [-1, 1])
    c.gridMesh(2, 24, (i, j) => {
      const y = l0 + (l1 - l0) * i;
      const xb = c.xR - c.dir * c.pr;
      return new THREE.Vector3(xb + (c.edgeX(y) - xb) * j, y, e * (hwAt(y) + 0.004 * (1 - j)));
    }, flankOrange);
}

/** The number on each panel, black, bent round the front: from the lettering (none if it's blank or the default). */
function c387Logo(c: NoseCtx): void {
  const { y: ly, cap } = C387.letters;
  if (!stock.lettering || stock.lettering === DEFAULT_LETTERING) return;
  const { surf, tAtY, dir } = c;
  const m = mat(0x101010, { roughness: 0.5 });
  const yy0 = yAt(ly);
  const zIn = C387.frame.w / 2;
  const zOut = uC * hwAt(yy0);
  const width = zOut - zIn - 0.1;
  branded(c.g, (bg) => {
    for (const e of [-1, 1]) {
      const geo = letterGeometry(letterFont(), stock.lettering, { capHeight: cap, depth: 0.004, tracking: 0.08, maxWidth: width });
      if (!geo) return;
      geo.computeBoundingBox();
      const bb = geo.boundingBox!;
      geo.translate(-(bb.min.x + bb.max.x) / 2, yy0 - cap / 2, 0);
      // (each point across onto the front at its height, a little proud of it; turned to read from ahead)
      const zMid = (e * (zIn + zOut)) / 2;
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const [x, yy, z] = [p.getX(i), p.getY(i), p.getZ(i)];
        const zz = -dir * x + zMid;
        const u = zz / hwAt(yy);
        const q = surf(tAtY(u, yy), u);
        p.setXYZ(i, q.x + dir * (0.007 + z), yy, zz);
      }
      geo.computeVertexNormals();
      const mm = mesh(geo, m);
      mm.castShadow = false;
      bg.add(mm);
    }
  });
}

/** Two lamps in each housing: the headlight outboard (white, or off), the white and red lamp inboard. */
function c387Lamps(c: NoseCtx): void {
  const { g, o, surf, tAtY, normal } = c;
  const L = C387.lamps;
  const y = yAt(L.y);
  for (const e of [-1, 1])
    for (const [z, r, m] of [[L.head.z, L.head.r, lampMaterial('white', o.frontOfTrain)], [L.tail.z, L.tail.r, dualLampMaterial(o.frontOfTrain, o.rearOfTrain)]] as const) {
      const u = (e * z) / hwAt(y);
      const t = tAtY(u, y);
      lampOn(g, surf(t, u), normal(t, u), r, m);
    }
}

/** Whether the point z across at height y (seen from ahead) is in the coupler's recess. */
function recessZ(y: number): number {
  const R = C387.recess;
  const yc = yAt(R.top) - R.r;
  if (y <= yc) return R.z;
  const dy = y - yc;
  return dy >= R.r ? 0 : R.z - R.r + Math.sqrt(R.r * R.r - dy * dy);
}
/** The skirt's front at u across and height y: the nose's plan carried down, set back as the skirt's front curves back. */
function skirtFront(c: NoseCtx): (u: number, y: number) => THREE.Vector3 {
  const { surf, dir, bb } = c;
  return (u, y) => {
    const p = surf(0, u);
    p.x -= dir * (skirtBack(y - yAt(0)) + setback387(u, y) - setback387(u, bb));
    p.z *= hwAt(y) / hwAt(bb);
    p.y = y;
    return p;
  };
}

/**
 * The skirt, hanging from the nose's bottom edge, green: at each height below it the front's plan
 * carried on down (upright, then curving back at the bottom), narrowed as the sides curve in below
 * their widest; along the flanks the sides' curve carried on down, shallower towards the back, from
 * its full depth to nothing just ahead of the bogie; the coupler's recess open in its middle.
 */
function c387Skirt(c: NoseCtx): void {
  const { g, bb, dir, xF } = c;
  const K = C387.skirt;
  const H = bb - yAt(K.bottom);
  const flankX = xF - dir * Math.min(K.end, dir * (xF - skirtFlankX(c)));
  const front = skirtFront(c);
  const sEnd = dir * (xF - flankX);
  const depth = (x: number) => H * (1 - THREE.MathUtils.smoothstep(dir * (xF - x), K.full, sEnd));
  const flank = (e: number, k: number, f: number) => {
    const x0 = xF - dir * (C387.ahead + planDepth387(bb));
    const xTop = x0 + (flankX - x0) * k;
    const y = bb + 0.02 - (depth(xTop) + 0.02) * f;
    const xc = front(e, y).x;
    return new THREE.Vector3(xc + (flankX - xc) * k, y, e * (hwAt(y) - 0.002));
  };
  const yOf = (f: number) => bb + 0.02 - (H + 0.02) * f;
  const ROWS = 12;
  const grid = (cols: number, p: (f: number, j: number) => THREE.Vector3, m: THREE.Material) => {
    const pos: number[] = [];
    const idx: number[] = [];
    for (let k = 0; k <= ROWS; k++) {
      for (let j = 0; j <= cols; j++) {
        const q = p(k / ROWS, j);
        pos.push(q.x, q.y, q.z);
      }
      if (k) for (let j = 1; j <= cols; j++) {
        const a = (k - 1) * (cols + 1) + j - 1;
        idx.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1);
      }
    }
    const mm = meshFrom(pos, idx, m);
    mm.receiveShadow = false;
    g.add(mm);
  };
  const green = mat(C165.green, { roughness: 0.4, side: THREE.DoubleSide });
  const FLANK = Math.max(2, Math.ceil(sEnd / 0.1));
  for (const e of [-1, 1]) grid(FLANK, (f, j) => flank(e, j / FLANK, f), green);
  // (either side of the recess, from the side to its upright side at each height, spaced round the front)
  const COLS = 20;
  for (const e of [-1, 1])
    grid(COLS, (f, j) => {
      const y = yOf(f);
      return front(frontArc.spacing(e, (e * recessZ(y)) / hwAt(y), j / COLS), y);
    }, green);
  c387Recess(c);
}

/** The front's point at z across and height y: on the nose's surface, or below it, on the skirt. */
function frontPoint(c: NoseCtx): (z: number, y: number) => THREE.Vector3 {
  const { surf, tAtY, bb } = c;
  const skirt = skirtFront(c);
  return (z, y) => {
    const u = z / hwAt(y);
    return y >= bb ? surf(tAtY(u, y), u) : skirt(u, y);
  };
}

/** The coupler's recess under the frame: a dark box open at the front and below, its walls straight back from the opening's edge to an upright back. */
function c387Recess(c: NoseCtx): void {
  const { g, dir, xF } = c;
  const Rc = C387.recess;
  const at = frontPoint(c);
  const [y0, y1] = [yAt(C387.skirt.bottom), yAt(Rc.top)];
  const yc = y1 - Rc.r;
  const N = 12;
  const outline: [number, number][] = [];
  for (let i = 0; i < N; i++) outline.push([-Rc.z, y0 + ((yc - y0) * i) / N]);
  for (let i = 0; i <= N; i++) {
    const a = Math.PI - (Math.PI / 2) * (i / N);
    outline.push([-Rc.z + Rc.r + Rc.r * Math.cos(a), yc + Rc.r * Math.sin(a)]);
  }
  for (let i = 1; i < N; i++) outline.push([-Rc.z + Rc.r + (2 * (Rc.z - Rc.r) * i) / N, y1]);
  const half = outline.length;
  for (let i = half - 1; i >= 0; i--) outline.push([-outline[i][0], outline[i][1]]);
  const rim = outline.map(([z, y]) => at(z, y));
  const xB = xF - dir * Rc.back;
  const back = rim.map((q) => new THREE.Vector3(xB, q.y, q.z));
  const pos: number[] = [];
  for (let i = 0; i < rim.length - 1; i++) for (const q of [rim[i], rim[i + 1], back[i + 1], rim[i], back[i + 1], back[i]]) pos.push(q.x, q.y, q.z);
  for (const [a, b, d] of THREE.ShapeUtils.triangulateShape(back.map((q) => new THREE.Vector2(q.z, q.y)), [])) for (const q of [back[a], back[b], back[d]]) pos.push(q.x, q.y, q.z);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const m = mesh(geo, mat(0x1c1d1e, { roughness: 0.85, side: THREE.DoubleSide }));
  m.castShadow = false;
  g.add(m);
}

/** The coupler: its shank from the recess's back, its dark head at the tip. */
function c387Coupler(c: NoseCtx): void {
  const { g, xF, dir, couplerY, dark } = c;
  const [x0, x1] = [xF - dir * C387.recess.back, xF - dir * 0.15];
  g.add(box(Math.abs(x1 - x0), 0.2, 0.24, dark, (x0 + x1) / 2, couplerY, 0));
  // (its head turning with the gangway frame's face: see c387Front)
  endSwivel(g, xF).add(box(0.13, 0.26, 0.36, dark, xF - dir * 0.085, couplerY, 0));
}

const C387_NOSE: NoseType = {
  body: () => C165.green,
  roughness: 0.4,
  halfWidth: (y) => hwAt(y),
  lift: (_f, yy) => yy,
  profile: c387Profile,
  roof: () => 1,
  openFlanks: true,
  plan: plan387,
  planDepth: planDepth387,
  front: c387Front,
  logo: c387Logo,
  lamps: c387Lamps,
  couplerY: () => yAt(C387.couplerY),
  coupler: c387Coupler,
  setIn: c387Surface,
  skirt: c387Skirt,
};

/**
 * The driver's eye, in the middle of a windscreen at the usual eye height (2.7 m), just ahead of
 * it (so the glass, opaque, doesn't hide the view): how far behind the tip, how far off the middle.
 */
function c387Seat(): { back: number; side: number } {
  const y = yAt(2.7);
  const side = ((C387.frame.w / 2 + uC * hwAt(y)) / 2);
  return { back: C387.ahead + faceBack(2.7) + setback387(side / hwAt(y), y) - 0.05, side };
}

export const CLASS_387: UnitType = {
  driverWindow: () => C387.cabDoor.mid,
  powerSupply: 'overhead',
  nose: C387_NOSE,
  spec: C387_SPEC,
  // (units of four, else as few cars short of it as make the train: five cars as three and two)
  form: unitRun((n) => rankedUnits(n, { 4: 0, 3: 1, 2: 2, 1: 3 })),
  // (one pantograph a unit: at the back of its middle car, the front one of two)
  pantos: (i, m): [Panto, Panto] => [null, i === Math.ceil(m / 2) - 1 ? 'raised' : null],
  build: make387Car,
  ownBogies: true,
  endWheelbase: C387.wheelbase,
  inset: c387Inset,
  single: c387Single,
  plainAxles: true,
  halfWidth: hwAt,
  driverSeat: c387Seat(),
  gangway: gangway(),
  // (coupler face to coupler face between units: a cab car's length runs to its face, the gangway frame's too)
  unitGap: 0,
  doors: (c) => c387Layout(c).doors.filter((d) => !d.driver).map((d) => d.x),
};
