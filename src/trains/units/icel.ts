import * as THREE from 'three';
import { letterFont, letterGeometry } from '../../wallLetters';
import type { Font } from 'opentype.js';
import { bias, bisect, box, flatOn, mat, mesh, meshFrom, shared } from '../../util';
import { RAIL_TOP } from '../../railway';
import { stock } from '../../stock';
import type { Car, CarSpec, DoorCar, Drawbar, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { BAND_GLASS, ICE_LETTERS } from '../liveries';
import { addHangingCoupling, cornerArcs, COUPLING_Y, curveRoofEnd, iceSkirtSection, lampMaterial, roundedRect, roundedRectGeo } from '../kit/parts';
import { addSideLetters, branded, dbLogo } from '../kit/lettering';
import { addPlateBuffers, type SideBuffer } from '../kit/buffers';
import { addUnitPantograph } from '../kit/pantograph';
import { endWheelbase, UNIT_WHEEL_R, unitBody, unitRunningGear, type UnitSpec } from '../kit/units';
import { buildNose, gentleSqueeze, type NoseCtx, noseDbLogo, type NoseFrame, noseRound, type NoseType, plainSkirt, skirtFlankX, skirtStrip, SqueezeAbove } from '../kit/nose';

/**
 * The ICE L's body, cab and cab bogie: a flat roof rounded at its edges; a short, nearly upright
 * front.
 */
const ICEL_SPEC: UnitSpec = { dim: { bodyBottom: RAIL_TOP + 1.06 /* the locomotive's sides reach lower: ICL.locoBottom */, eaves: RAIL_TOP + 3.02 /* the sides' tops */, roofRise: 0.93, planRound: 0.4, nose: 1.6 /* far enough back for the lean to round over into the roof without steepening first */, jointGap: 0.6, width: 3.0 }, cabExtra: 0, endBogie: 4.9 };

/** The step recessed into the body under a cab door (ICL.stepPocket), on one side, at x0..x1 along the car: a dark hollow and a grey tread. */
function addStepPocket(g: THREE.Group, x0: number, x1: number, side: number, hw: number): void {
  const onSide = flatOn(g, hw);
  // Its tread no lower than the body's bottom; the pocket as deep above it.
  const [, , tread0, top0] = ICL.stepPocket;
  const tread = Math.max(tread0, consist.dim.bodyBottom - RAIL_TOP);
  const top = tread + (top0 - tread0);
  const w = Math.abs(x1 - x0);
  const xm = (x0 + x1) / 2;
  onSide(new THREE.PlaneGeometry(w, top - tread), mat(0x2a2d30, { roughness: 0.8, ...bias(3) }), xm, RAIL_TOP + (tread + top) / 2, side, 0.002);
  g.add(box(w, 0.025, 0.08, mat(0x8a9096, { roughness: 0.6 }), xm, RAIL_TOP + tread + 0.0125, side * (hw - 0.035)));
}

/**
 * The ICE L (heights above the rails): its locomotive, Talgo's Travca (class 105), white with a
 * red stripe low along the sides; ICL.cab holds the carriages' dimensions.
 */
export const ICL = {
  len: 19.7, endOverhang: 0.54 /* the end car's hood past its dark end face */,
  /** That hood: how far it narrows at each side and drops at the roof out to its end, and its walls' thickness (at the face, at its end). */
  hood: { narrow: 0.18, drop: 0.16, thick: [0.1, 0.02] },
  skirt: 0x4a4f55, white: 0xf1f2f0, red: 0xec0016, dark: 0x3a3e42, grey: 0xb7bbbf,
  /** The locomotive's stripe (bottom, top). */
  stripe: [1.33, 1.53],
  /** The lettering on the red stripe, breaking it: its letters' height, the stripe's gap either side of them; on a driving trailer, centred this far from the nose's tip, at most this wide. */
  lettering: { cap: 0.37, gap: 0.08, at: 4.5, maxW: 2.6 },
  /** The logo on each car's stripe, in the middle of its low stretch, breaking it: its plate's height, its widest. */
  stripeLogo: { h: 0.24, maxW: 1.2 },
  /** The nose's profile: upright to leanFrom, then leaning back leanSlope per metre up (about 33°) to leanTop, then rounding over into the roof. */
  leanFrom: 1.9, leanSlope: 0.65, leanTop: 3.3,
  /** The locomotive's sides' bottom, lower than the cars'. */
  locoBottom: 0.88,
  /** The windscreen's black border: across the whole flat part of the front (ICL_FRONT_FLAT), from its bottom up to topMargin below the nose's top edge; its glass inset from the border's sides by side, from its bottom to its top (heights). */
  border: { bottom: 2.25, topMargin: 0.15, side: 0.05 }, pane: [2.45, 3.27],
  /** The grilles on the cars' middle-height roof (the air-conditioning units' housings): from, to across (fractions of the half-width); the front's logo height. */
  roofGrille: [0.69, 0.86], logoY: 2.05,
  /** The lamps (across, as a fraction of the half-width; height). */
  lampU: 0.6, lampY: 1.73,
  /** The grille: one black trapezium between the lamps, its half-width at its foot and at its top (metres), from foot to top (heights); the dark recess round the buffers (half-width, top). */
  grille: [0.6, 0.69, 1.5, 1.81], recess: [0.78, 1.42],
  /** The lamp in the middle above the windscreen: its height, its radius. */
  topLamp: [3.45, 0.075],
  /** (from the nose's tip) The cab door (from, to; bottom, top), the side window ahead of it (from,
   * to; bottom, top), the one-step ladder under the door (from, to; its foot, its step's height),
   * and where the nose's skirt ends (its top edge). */
  door: [2.42, 2.89, 1.39, 3.02], sideWin: [1.47, 1.92, 2.42, 2.93], ladder: [2.47, 2.83, 0.57, 0.615], skirtBack: 2.0,
  /** The side window's top corner nearest the nose: cut off at 45°, this far along each edge. */
  sideWinCut: 0.14,
  /** The black border round the side window and the door windows. */
  windowBorder: 0.025,
  /** (the locomotive's and driving trailer's alike, from the tip) The step recessed into the body under the cab door (from, to; its tread, its top). */
  stepPocket: [2.51, 2.79, 1.09, 1.24],
  /** The carriages (distances from the driving trailer's nose's tip, heights above the rails):
   * the full-height section's length (the driving trailer's, the end car's); the low section's
   * body bottom, grey band's top, eaves and roof rise; the bogie under the cab section. */
  cab: { highLen: 6.04, endHighLen: 6.5, lowBottom: 0.35, greyTop: 0.76, lowEaves: 3.02, lowRise: 0.53, bogie: 4.2,
    /** (from the nose's tip) Its upper window run (glass from, to) and where its lower one starts (to gangwayGap short of its end). */
    highRun: [3.86, 6.14], lowFrom: 7.51,
    /** The window runs' panes (iclRun): full and narrow end panes' widths, and one pillar between them all; how far a run behind a door starts from the door's far edge; the upper and lower strips' glass (bottom, top). */
    pane: { full: 1.3, narrow: 0.62, pillar: 0.45 }, doorGap: 0.6,
    highY: [2.03, 2.78], lowY: [1.45, 2.23],
    /** The black surround of each window strip, beyond its glass. */
    stripBorder: 0.05,
    /** Both cars' stripe (bottom, top) along the high section, and below the lower windows (it
     * drops in an S between the two). */
    stripe: [1.41, 1.57], lowStripe: [1.07, 1.27],
    /** The end car (next to the locomotive), from its end there: its upper window run over its
     * bogie (glass from, to); its passenger door behind the bogie, on the low floor (from, to;
     * its floor the grey band's top, its top); its bogie's centre. */
    endRun: [1.59, 6.26],
    endDoor: [7.11, 8.22], endDoorTop: 2.955, endBogie: 4.26,
    /** The end car's door window (width, bottom, top: square-cornered); the doors' black frame: its sides' width, its top's, and its outer top corners' radius. */
    endDoorWin: [0.55, 1.49, 2.7], endDoorFrame: { side: 0.15, top: 0.11, r: 0.13 },
    /** The driving trailer's cab door (from, to along from its nose's tip; bottom, top), the side
     * window ahead of it (from, to; bottom, top), the two-step ladder under the door (from, to;
     * its foot, its steps' heights), and where the nose's skirt ends (its top edge). */
    cabDoor: [2.42, 2.88, 1.4, 3.02], cabWin: [1.47, 1.92, 2.43, 2.93], ladder: [2.44, 2.85, 0.35, 0.67, 0.38], skirtBack: 2.14,
    /** The end car's dark grey skirt behind its face (from, to, bottom): two steps down; and how far its sides lean in at the bottom. */
    endSkirt: [[0.73, 1.26, 0.81], [1.26, 1.97, 0.68]], endSkirtIn: 0.07,
    /** The intermediate cars (second class, as cars 3, 5, 7 and 9), measured from the door end: the roof raised to the middle height there (rising from, to; falling from, to). */
    midRoof: [0.3, 1.05, 4.3, 5.05],
    /** The gap from every doorless gangway end to its first window's glass; the intermediate cars' door centre. */
    gangwayGap: 1.46,
    midDoor: 1.78,
    /** How much longer than the intermediate cars the end car (to its buffers' faces) and the
     * driving trailer (to its nose's tip) are, from the gangway axle at the default length. */
    endExtra: 18.19 - 13.72, trailerExtra: 17.92 - 13.72,
    /** The end car's roof steps (as roofSteps): the first a straight slope, the door centred under it; the second barely a step. */
    endRoofSteps: [6.97, 8.39, 11.4, 12.2],
    /** The roof's two S steps down (from, to, from, to, along), and the middle height's eaves above the lower section's. */
    roofSteps: [7.66, 8.35, 11.92, 13.12] },
};
/** How much of the front's width (either side of the middle, as a fraction) is flat, before its corners round back. */
const ICL_FRONT_FLAT = 0.72;
/** How far the front is rounded back in plan at u across: flat over most of its width, a quarter circle at the corners. */
const iclRound = cornerArcs(1 - ICL_FRONT_FLAT);

/** A smooth curve through (x, y) points (x rising), never overshooting them (monotone cubic). */
function smoothThrough(pts: [number, number][]): (x: number) => number {
  const n = pts.length;
  const d = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / (p[0] - pts[i][0]));
  const m = pts.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x: number) => {
    let i = 0;
    while (i < n - 2 && x > pts[i + 1][0]) i++;
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const hh = x1 - x0;
    const t = THREE.MathUtils.clamp((x - x0) / hh, 0, 1);
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * hh * m[i] + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * hh * m[i + 1];
  };
}
/** A roof's section, symmetric across: smoothThrough the points (u from 0 the middle to 1 the side). */
function roofSection(pts: [number, number][]): (u: number) => number {
  const f = smoothThrough(pts);
  return (u) => f(Math.min(1, Math.abs(u)));
}
/**
 * The roofs' sections: at u across (0 the middle, ±1 the sides' tops), how far up from the sides'
 * tops towards the roof's top (0 to 1). The full-height section's (and the locomotive's), and the low section's.
 */
const iclRoofHigh = roofSection([[0, 1], [0.34, 0.957], [0.48, 0.903], [0.62, 0.806], [0.76, 0.677], [0.83, 0.55], [0.9, 0.33], [0.966, 0.14], [1, 0]]);
const iclRoofLow = roofSection([[0, 1], [0.28, 0.96], [0.59, 0.94], [0.69, 0.8], [0.79, 0.65], [0.9, 0.45], [1, 0]]);
/** The air-conditioning units' housing on the low roof, giving the middle height: at u across (as a fraction of the half-width), its height above the sides' tops in metres. */
const iclRoofUnit = roofSection([[0, 0.59], [0.21, 0.58], [0.59, 0.57], [0.62, 0.55], [0.69, 0.52], [0.76, 0.46], [0.86, 0.29], [0.9, 0.27], [1, 0]]);
/** Samples across a roof (-1 to 1), crowded towards its edges, where its shoulders curve tightly. */
const ICL_ROOF_US = Array.from({ length: 41 }, (_, i) => -Math.cos((i / 40) * Math.PI));
const ICEL_NOSE: NoseType = {
  body: () => ICL.white,
  roughness: 0.4,
  profile: iclProfile,
  // As the surface at its very edge, so the flank's top meets it exactly.
  sides: (f, mid) => {
    const { bb, eavesN, D } = f;
    const ySf = bb + (RAIL_TOP + ICL.leanTop - bb) * ((eavesN - bb) / (eavesN - bb + D.roofRise));
    return new SqueezeAbove(mid, ySf, eavesN + D.roofRise, (eavesN - ySf) / (eavesN + D.roofRise - ySf), true);
  },
  roof: iclRoofHigh,
  plan: iclRound,
  // Flat below its top rounding; the band above the lean squeezed to the arch's height at u,
  // the lean's top lowered with it in proportion, so the surface never creases.
  lift: (f, y, hu) => {
    const { bb, eavesN, rise } = f;
    const yS = bb + (RAIL_TOP + ICL.leanTop - bb) * (hu / (eavesN - bb + rise));
    return gentleSqueeze(y, yS, eavesN + rise, (bb + hu - yS) / (eavesN + rise - yS));
  },
  flankStripes: (c) => {
    const st = c.o.stripe ?? ICL.stripe;
    c.flankStripe(RAIL_TOP + st[0], RAIL_TOP + st[1], ICL.red);
  },
  front: iclFront,
  logo: (c) => noseDbLogo(c, RAIL_TOP + ICL.logoY, 0.01, 0.3, 1.2),
  lamps: iclLamps,
  coupler: iclCoupler,
  plough: { top: (c) => RAIL_TOP + (c.o.skirtTo ?? 0.85) },
  skirt: iclSkirt,
};

/** An ICE L car, with how its layout varies. */
interface IclCar extends UnitCar {
  /** (an intermediate car) Turned round, its door towards the driving trailer (cars 13-16), not the locomotive. */
  turned?: boolean;
  /** (an intermediate car) No door, laid out as car 11. */
  doorless?: boolean;
  /** (the driving trailer) With a passenger door near its gangway end, as in a short train. */
  door?: boolean;
  /** (one carriage) The end car and the driving trailer in one: the end car's end at the front, the trailer's cab at the back. */
  solo?: boolean;
}

/**
 * The locomotive, then n carriages: the end car; intermediate cars (doors towards the locomotive),
 * from 6 with a doorless one before the last; one car turned round per 4 carriages; the driving
 * trailer, with a door when none is turned. One carriage: end car and driving trailer in one.
 */
function icelFormation(n: number, L: number): CarSpec[] {
  const cars: Omit<IclCar, 'offset'>[] = [{ len: ICL.len, cabFront: true, cabRear: true, pantoFront: 'folded', pantoRear: 'raised', role: 'power' }];
  const k = Math.max(1, n);
  const turned = Math.floor(k / 4);
  const doorless = k >= 6 ? 1 : 0;
  const forward = k - 2 - turned - doorless;
  const coach = (o: Partial<IclCar>): Omit<IclCar, 'offset'> => ({ len: L, cabFront: false, cabRear: false, pantoFront: null, pantoRear: null, role: 'coach' as const, ...o });
  if (k === 1) cars.push({ len: L + ICL.cab.endExtra + ICL.cab.trailerExtra, cabFront: false, cabRear: true, pantoFront: null, pantoRear: null, role: 'endCar', solo: true });
  else cars.push({ len: L + ICL.cab.endExtra, cabFront: false, cabRear: false, pantoFront: null, pantoRear: null, role: 'endCar' });
  const before = doorless ? forward - 1 : Math.max(0, forward);
  for (let i = 0; i < before; i++) cars.push(coach({ turned: false }));
  if (doorless) cars.push(coach({ turned: false, doorless: true }), coach({ turned: false }));
  for (let i = 0; i < turned; i++) cars.push(coach({ turned: true }));
  if (k > 1) cars.push({ len: L + ICL.cab.trailerExtra, cabFront: false, cabRear: true, pantoFront: null, pantoRear: null, role: 'drivingTrailer', door: turned === 0 });
  return cars;
}

/** One end of a car: what it is; the full-height section there, if any (its length, its bogie's centre, its roof's steps down, its window strip's panes), and where the stripe drops from its height (from, to); all measured from that end. */
type IclEnd = {
  kind: 'cab' | 'hood' | 'gangway';
  high?: { len: number; bogie: number; roofSteps: number[]; win: number[][] };
  drop?: [number, number];
};
/** How a car is laid out, measured from its end A (its front or rear as built): its ends, low window panes and passenger doors (from, to), and whether it runs turned round. */
type IclSpec = {
  /** Its ends: A (the end its other measurements start from), then B. */
  ends: [IclEnd, IclEnd];
  from: 'front' | 'rear';
  turned: boolean;
  /** (no high section) The roof raised to the middle height over a stretch: rising from, to; falling from, to. */
  midRoof?: number[];
  lowWin: number[][];
  doors: number[][];
};
/**
 * The panes (glass from, to) of a window run from `from` to `to`: full panes and up to two narrow
 * end ones, fixed pillars, all scaled alike to fill it, nearest their standard widths (ICL.cab.pane).
 * A lone narrow pane goes at `from`, the run's door (or cab) end.
 */
function iclRun(from: number, to: number): number[][] {
  // Laid out from `from`: if that's the far end, mirrored.
  if (to < from) return iclRun(to, from).map(([a, b]) => [to + from - b, to + from - a]).reverse();
  const { full, narrow, pillar } = ICL.cab.pane;
  const len = to - from;
  let best: { nf: number; nn: number; k: number; cost: number } | null = null;
  for (let nn = 0; nn <= 2; nn++) {
    for (let nf = 0; nf <= 20; nf++) {
      const n = nf + nn;
      if (n === 0) continue;
      const glass = len - (n - 1) * pillar;
      if (glass <= 0) break;
      const k = glass / (nf * full + nn * narrow);
      const cost = Math.abs(Math.log(k));
      if (!best || cost < best.cost - 1e-9) best = { nf, nn, k, cost };
    }
  }
  if (!best) return [];
  const widths: number[] = Array(best.nf).fill(full * best.k);
  if (best.nn === 2) { widths.unshift(narrow * best.k); widths.push(narrow * best.k); }
  else if (best.nn === 1) widths.unshift(narrow * best.k);
  let x = from;
  return widths.map((w) => {
    const pane = [x, x + w];
    x += w + pillar;
    return pane;
  });
}
function iclSpec(c: UnitCar): IclSpec {
  const { turned, doorless, door: withDoor, solo } = c as IclCar; // only ever an ICE L car, as icelFormation made it
  const C = ICL.cab;
  // A run ends gangwayGap short of the doorless gangway end B; a run behind a door starts
  // doorGap past its far edge.
  const toB = c.len - C.gangwayGap;
  const behind = (door: number[]) => door[1] + C.doorGap;
  const gangway: IclEnd = { kind: 'gangway' };
  // The end car's end towards the locomotive, and the driving trailer's cab end.
  const hoodEnd: IclEnd = { kind: 'hood', high: { len: C.endHighLen, bogie: C.endBogie, roofSteps: C.endRoofSteps, win: iclRun(C.endRun[0], C.endRun[1]) }, drop: [C.endRun[1] + 0.06, C.endDoor[0]] };
  const cabEnd: IclEnd = { kind: 'cab', high: { len: C.highLen, bogie: C.bogie, roofSteps: C.roofSteps, win: iclRun(C.highRun[0], C.highRun[1]) }, drop: [C.highRun[1] + 0.06, C.lowFrom - 0.06] };
  const dw = C.endDoor[1] - C.endDoor[0];
  // A train of one carriage: the end car's end at the front, the driving trailer's at the back,
  // the end car's door.
  if (solo) return { ends: [hoodEnd, cabEnd], from: 'rear', turned: true, lowWin: iclRun(behind(C.endDoor), c.len - C.lowFrom), doors: [C.endDoor] };
  if (c.role === 'endCar') return { ends: [hoodEnd, gangway], from: 'rear', turned: true, lowWin: iclRun(behind(C.endDoor), toB), doors: [C.endDoor] };
  if (c.role === 'drivingTrailer') {
    // With a door: near its gangway end, as the turned intermediate cars', its window run laid
    // out from it back towards the cab.
    const door = [c.len - C.midDoor - dw / 2, c.len - C.midDoor + dw / 2];
    return { ends: [cabEnd, gangway], from: 'front', turned: true, ...(withDoor ? { lowWin: iclRun(door[0] - C.doorGap, C.lowFrom), doors: [door] } : { lowWin: iclRun(C.lowFrom, toB), doors: [] }) };
  }
  // An intermediate car: measured from its front as built, its door end.
  const door = [C.midDoor - dw / 2, C.midDoor + dw / 2];
  return { ends: [gangway, gangway], from: 'front', turned: turned ?? true, midRoof: C.midRoof, lowWin: iclRun(doorless ? C.gangwayGap : behind(door), toB), doors: doorless ? [] : [door] };
}
/** Whether a car's end A ends up at its front in the train: at its front as built, unless turned round. */
const iclAFront = (sp: IclSpec) => (sp.from === 'front') !== sp.turned;

/** A car's passenger doors' centres (local x, its front +x); none on the locomotive. */
function iclDoors(car: DoorCar): number[] {
  const c = car as UnitCar; // only ever asked about the ICE L's own cars, which carry their layout flags
  if (c.role === 'power') return [];
  const sp = iclSpec(c);
  const flip = iclAFront(sp) ? -1 : 1;
  return sp.doors.map(([a, b]) => flip * (-c.len / 2 + (a + b) / 2));
}

/** Materials shared by every ICE L vehicle, frozen; util.shared keeps them out of a car's disposal. */
const ICL_MATS = Object.freeze({
  dark: shared(mat(ICL.dark, { roughness: 0.7 })),
  white: shared(mat(ICL.white, { roughness: 0.4 })),
  seam: shared(mat(0x9aa0a6, { roughness: 0.7, ...bias(3) })),
  rail: shared(mat(0xc9ccd0, { metalness: 0.5, roughness: 0.4 })),
  ladder: shared(mat(0x5b6166, { roughness: 0.6 })),
  border: shared(mat(0x15181b, { roughness: 0.6 })),
  sideGlass: shared(mat(BAND_GLASS, { roughness: 0.15, metalness: 0.2, ...bias(4) })),
});

/**
 * A window w by h centred on the origin, its corners rounded by r, except its top corner on the
 * cutSide (-1 or 1) of x, which is cut off at 45° by cut along each edge (none if 0).
 */
function chamferedWindow(w: number, h: number, r: number, cut = 0, cutSide = 1): THREE.Shape {
  const shape = roundedRect(w, h, r) as THREE.Shape;
  if (!cut) return shape;
  const [x, y] = [w / 2, h / 2];
  const s = new THREE.Shape();
  s.moveTo(-x + r, -y);
  s.lineTo(x - r, -y);
  s.quadraticCurveTo(x, -y, x, -y + r);
  s.lineTo(x, y - cut);
  s.lineTo(x - cut, y);
  s.lineTo(-x + r, y);
  s.quadraticCurveTo(-x, y, -x, y - r);
  s.lineTo(-x, -y + r);
  s.quadraticCurveTo(-x, -y, -x + r, -y);
  if (cutSide < 0) return new THREE.Shape(s.getPoints(8).map((p) => new THREE.Vector2(-p.x, p.y)).reverse());
  return s;
}

/** A window's shape grown outwards by b on every side (its border's outline). */
const grownWindow = (w: number, h: number, r: number, b: number, cut = 0, cutSide = 1) =>
  chamferedWindow(w + 2 * b, h + 2 * b, r + b, cut && cut + b * (2 - Math.SQRT2), cutSide);

/**
 * A cab's side fittings on both sides of a body hw wide: the door's seams with grab rails, the
 * side window, the step pocket and a ladder (from, to; foot; each step's height), all as
 * distances from the nose's tip, at(d) giving local x.
 */
function addIclCabSides(g: THREE.Group, at: (d: number) => number, hw: number, o: { door: number[]; win: number[]; ladder: number[] }, M: typeof ICL_MATS): void {
  const flat = flatOn(g, hw);
  const y = (h: number) => RAIL_TOP + h;
  const bb = consist.dim.bodyBottom;
  const span = (a: number, b: number) => [Math.min(at(a), at(b)), Math.max(at(a), at(b))];
  const [d0, d1, dB, dT] = o.door;
  const [x0, x1] = span(d0, d1);
  const [w0, w1, wB, wT] = o.win;
  const [l0, l1, foot, ...steps] = o.ladder;
  const [lx0, lx1] = span(l0, l1);
  for (const side of [-1, 1]) {
    const z = side * (hw + 0.01);
    for (const x of [x0, x1]) g.add(box(0.02, y(dT) - y(dB), 0.008, M.seam, x, (y(dB) + y(dT)) / 2, z));
    for (const yy of [y(dB), y(dT)]) g.add(box(x1 - x0 + 0.02, 0.02, 0.008, M.seam, (x0 + x1) / 2, yy, z));
    for (const x of [x0 - 0.1, x1 + 0.1]) g.add(box(0.035, 1.2, 0.04, M.rail, x, y(2.2), side * (hw + 0.03)));
    // Its top corner nearest the nose cut off: on +z the shape's own x runs along the car's, on -z it is turned round.
    const noseSide = Math.sign(at(w0) - at(w1)) * side;
    const [ww, wh, wx, wy] = [w1 - w0, wT - wB, at((w0 + w1) / 2), y((wB + wT) / 2)];
    flat(new THREE.ShapeGeometry(grownWindow(ww, wh, 0.08, ICL.windowBorder, ICL.sideWinCut, noseSide), 6), M.border, wx, wy, side, 0.012);
    flat(new THREE.ShapeGeometry(chamferedWindow(ww, wh, 0.08, ICL.sideWinCut, noseSide), 6), M.sideGlass, wx, wy, side, 0.014);
    addStepPocket(g, at(ICL.stepPocket[0]), at(ICL.stepPocket[1]), side, hw);
    for (const x of [lx0, lx1]) g.add(box(0.04, bb - y(foot), 0.04, M.ladder, x, (bb + y(foot)) / 2, side * (hw + 0.02)));
    // Steps 6 cm thick, 8 cm deep, standing 4 cm out from the side.
    for (const h of steps) g.add(box(lx1 - lx0, 0.06, 0.08, M.ladder, (lx0 + lx1) / 2, y(h), side * hw));
  }
}

/**
 * A grille on a roof's sloping shoulder, on both sides: a panel len by span with n slats across
 * it, its middle at (x, y, z) on the +z side, leaned back by tilt about x, then proud along its
 * face; mirrored to -z.
 */
function addRoofGrilles(parent: THREE.Object3D, x: number, y: number, z: number, len: number, span: number, tilt: number, proud: number, slats: { n: number; h: number; out: number }, panelM: THREE.Material, slatM: THREE.Material): void {
  for (const side of [-1, 1]) {
    const grille = new THREE.Group();
    grille.add(mesh(new THREE.PlaneGeometry(len, span), panelM));
    for (let k = 0; k < slats.n; k++) grille.add(mesh(new THREE.PlaneGeometry(len - 0.1, slats.h), slatM, 0, -span / 2 + ((k + 0.5) * span) / slats.n, slats.out));
    grille.rotation.x = tilt;
    grille.position.set(0, y, z);
    grille.translateZ(proud);
    const holder = new THREE.Group();
    holder.position.x = x;
    holder.add(grille);
    if (side < 0) holder.rotation.y = Math.PI;
    holder.traverse((o) => { o.castShadow = false; });
    parent.add(holder);
  }
}

/** The lettering in grey, centred on (x, y) for each of xs, on both sides at z; returns its half-width, or null if none. */
function addIclLettering(g: THREE.Object3D, font: Font, xs: number[], y: number, z: number, maxWidth: number): number | null {
  const geo = letterGeometry(font, stock.lettering, { capHeight: ICL.lettering.cap, depth: 0.004, tracking: 0.1, maxWidth });
  if (!geo) return null;
  geo.computeBoundingBox();
  const bbx = geo.boundingBox!;
  const half = (bbx.max.x - bbx.min.x) / 2;
  geo.translate(-(bbx.min.x + bbx.max.x) / 2, -(bbx.min.y + bbx.max.y) / 2, 0);
  const m = mat(ICE_LETTERS, { roughness: 0.5 });
  for (const x of xs) addSideLetters(g, geo, m, x, y, z);
  return half;
}

const railY = (h: number) => RAIL_TOP + h;
const smooth = THREE.MathUtils.smoothstep;
/** How far x on a car is from its end k: A at -x, B at +x. */
const fromEnd = (c: UnitCar, k: number, x: number) => (k === 0 ? x + c.len / 2 : c.len / 2 - x);
/** A local x of end k's (built as end A's) in the car's frame. */
const toCar = (k: number, x: number) => (k === 0 ? x : -x);

/**
 * A car's end, laid out as end A's (local x as if at -x; mirrored for end B). s0: the rounded step
 * down behind the bogie, as far behind the rear axle as the wheel arch's top is above it; step:
 * where the low floor starts, never before that step down has room.
 */
type IclEndAt = { e: IclEnd; cab: boolean; hood: boolean; flankStart: number; ov: number; face: number; bx: number; s0: number; step: number; roofFrom: number };
function iclEndsAt(c: UnitCar, sp: IclSpec, at: (d: number) => number, inner: number): IclEndAt[] {
  const D = consist.dim;
  return sp.ends.map((e) => {
    const cab = e.kind === 'cab';
    const hood = e.kind === 'hood';
    const flankStart = cab ? at(D.nose + noseRound()) - 0.01 : hood ? at(0.02) : -inner;
    const ov = hood ? ICL.endOverhang : 0;
    const face = flankStart + ov;
    const bx = e.high ? at(e.high.bogie) : 0;
    const s0 = bx + endWheelbase() / 2 + (D.bodyBottom - (RAIL_TOP + UNIT_WHEEL_R));
    const step = e.high ? Math.max(at(e.high.len), s0 + 0.1) : -(c.len / 2 - UNIT_WHEEL_R - 0.08);
    const roofFrom = cab ? at(D.nose) : face;
    return { e, cab, hood, flankStart, ov, face, bx, s0, step, roofFrom };
  });
}

/**
 * A car's roof height at (x, z): the low section's, with at each high section's end that full
 * height, an S down to the middle height (the air-conditioning units' housing or the low roof,
 * whichever is higher) and another down to the low; without, raised to the middle height over
 * sp.midRoof. Where two ends overlap, on a short car, the higher wins.
 */
function iclRoofHeight(c: UnitCar, sp: IclSpec, hw: number, le: number): (x: number, z: number) => number {
  const D = consist.dim;
  const hiAt = (z: number) => D.eaves + D.roofRise * iclRoofHigh(z / hw);
  const loAt = (z: number) => le + ICL.cab.lowRise * iclRoofLow(z / hw);
  const midAt = (z: number) => Math.max(loAt(z), D.eaves + iclRoofUnit(z / hw));
  return (x, z) => {
    const lo = loAt(z);
    let h = lo;
    sp.ends.forEach((e, k) => {
      if (!e.high) return;
      const d = fromEnd(c, k, x);
      // On a short car, its step down to the low roof finishes short of the far end.
      const far = c.len - D.jointGap / 2 - 0.3;
      const [s1a, s1b] = e.high.roofSteps;
      const s2b = Math.min(e.high.roofSteps[3], far);
      const s2a = Math.min(e.high.roofSteps[2], s2b - 0.4);
      const hi = hiAt(z);
      const mid = midAt(z);
      h = Math.max(h, hi + (mid - hi) * smooth(d, s1a, s1b) + (lo - mid) * smooth(d, s2a, s2b));
    });
    if (sp.midRoof) {
      const d = fromEnd(c, 0, x);
      const [m1a, m1b, m2a, m2b] = sp.midRoof;
      h = Math.max(h, lo + (midAt(z) - lo) * (smooth(d, m1a, m1b) - smooth(d, m2a, m2b)));
    }
    return h;
  };
}

/** A surface lofted through rows (at each of rows, cols points from pt), added to parent. */
function loft(parent: THREE.Object3D, rows: number[], cols: number, pt: (x: number, j: number, i: number) => [number, number, number], m: THREE.Material): void {
  const pos: number[] = [];
  const idx: number[] = [];
  rows.forEach((x, i) => {
    for (let j = 0; j < cols; j++) pos.push(...pt(x, j, i));
    if (i) for (let j = 1; j < cols; j++) {
      const a = (i - 1) * cols + j - 1;
      idx.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
    }
  });
  // No shadow casting: double-sided, it would shade itself with its own back faces in diagonal stripes.
  parent.add(meshFrom(pos, idx, m));
}

/** Spans (from, to) with those that overlap merged into one. */
function mergeSpans(spans: number[][]): number[][] {
  const merged: number[][] = [];
  for (const m of [...spans].sort((p, q) => p[0] - q[0])) {
    const last = merged[merged.length - 1];
    if (last && m[0] <= last[1]) last[1] = Math.max(last[1], m[1]);
    else merged.push([...m]);
  }
  return merged;
}

/**
 * An ICE L carriage's shared parts: its spec, ends and group (end A at -x, at(d) the local x of a
 * distance from it), its half-width, the gangway's end (inner), the low section's bottom, eaves
 * and grey band's top, its roof's height, where the wheel arches start, and its own materials.
 */
type IclCarCtx = {
  c: UnitCar;
  sp: IclSpec;
  g: THREE.Group;
  W: number;
  hw: number;
  at: (d: number) => number;
  inner: number;
  lb: number;
  le: number;
  top: number;
  ends: IclEndAt[];
  roofH: (x: number, z: number) => number;
  anyHigh: boolean;
  archX: number;
  M: { whiteD: THREE.Material; glass: THREE.Material; redM: THREE.Material; bandM: THREE.Material; frameM: THREE.Material };
};

/**
 * An ICE L carriage from its spec (iclSpec), built with end A at the rear and turned round if that
 * end ends up at the front. Each end's own parts (a cab or hood with its full-height section, or
 * a gangway) are built as end A's, in a group turned round for end B.
 */
function makeIceLCar(c: UnitCar, index: number): Car {
  const D = consist.dim;
  const C = ICL.cab;
  const sp = iclSpec(c);
  const outer = new THREE.Group();
  const g = new THREE.Group();
  outer.add(g);
  if (iclAFront(sp)) g.rotation.y = Math.PI;
  const hw = D.width / 2;
  const M = {
    whiteD: new THREE.MeshStandardMaterial({ color: ICL.white, roughness: 0.4, side: THREE.DoubleSide }),
    glass: mat(BAND_GLASS, { roughness: 0.15, metalness: 0.2, ...bias(4) }),
    redM: mat(ICL.red, { roughness: 0.45, side: THREE.DoubleSide, ...bias(1) }),
    bandM: mat(0x15171a, { roughness: 0.4, ...bias(3) }),
    frameM: mat(0x15171a, { roughness: 0.5, ...bias(3) }),
  };
  const at = (d: number) => -c.len / 2 + d;
  const inner = c.len / 2 - D.jointGap / 2;
  const le = railY(C.lowEaves);
  const k: IclCarCtx = {
    c, sp, g, W: D.width, hw, at, inner, le, M,
    lb: railY(C.lowBottom),
    top: railY(C.greyTop),
    ends: iclEndsAt(c, sp, at, inner),
    roofH: iclRoofHeight(c, sp, hw, le),
    anyHigh: sp.ends.some((e) => e.high),
    archX: c.len / 2 - UNIT_WHEEL_R - 0.08,
  };
  addIclRoof(k);
  addIclLowSection(k);
  addIclSkirt(k);
  addIclStripe(k);
  if (sp.midRoof) addIclRoofGrille(k, at(sp.midRoof[1]), at(sp.midRoof[2]));
  for (const side of [-1, 1]) {
    addPaneBand(k, g, sp.lowWin.map(([a, b]) => [at(a), at(b)]), C.lowY[0], C.lowY[1], side);
    for (const [e0, e1] of sp.doors) addFramedDoor(k, e0, e1, side);
  }
  const buffers: SideBuffer[] = [];
  const midStretches = k.ends.flatMap((E, end) => addIclEnd(k, E, end, index, buffers));
  // Where two ends' middle-height stretches overlap, on a short car, one grille.
  for (const [a, b] of mergeSpans(midStretches)) addIclRoofGrille(k, a, b);
  const car = unitRunningGear(outer, c, ICL_MATS.dark);
  if (buffers.length) car.buffers = buffers;
  return car;
}

/**
 * The roof, lofted along the car, and along a high section its sides up from the low eaves. At a
 * cab its end row is tucked 4 cm in under the nose's top edge, so the two overlap rather than
 * leave hairline gaps where their samples differ.
 */
function addIclRoof(k: IclCarCtx): void {
  const { g, sp, ends, hw, le, roofH, anyHigh, M } = k;
  const us = ICL_ROOF_US;
  const xa = ends[0].roofFrom;
  const xb = -ends[1].roofFrom;
  const N = anyHigh || sp.midRoof ? 200 : 8;
  const xsR = Array.from({ length: N + 1 }, (_, i) => xa + ((xb - xa) * i) / N);
  loft(g, xsR, us.length, (x, j, i) => {
    const u = us[j];
    const tuck = noseRound() * iclRound(u) - 0.04;
    const atA = i === 0 && ends[0].cab;
    const atB = i === N && ends[1].cab;
    const xx = atA ? x + tuck : atB ? x - tuck : x;
    return [xx, roofH(x, u * hw) - (atA || atB ? 0.004 : 0), u * hw];
  }, M.whiteD);
  if (anyHigh) {
    const [fa, fb] = [ends[0].face, -ends[1].face];
    const xsS = Array.from({ length: N + 1 }, (_, i) => fa + ((fb - fa) * i) / N);
    for (const side of [-1, 1]) loft(g, xsS, 2, (x, j) => [x, j ? roofH(x, hw) : le, side * hw], M.whiteD);
  }
}

/**
 * The low section, white down to the grey band; at each gangway end a wheel arch over the
 * wheelset, the roof's end closed above it, a dark rubber surround.
 */
function addIclLowSection(k: IclCarCtx): void {
  const { g, sp, ends, W, hw, inner, lb, le, top, archX, M } = k;
  const { dark, white } = ICL_MATS;
  const archTop = RAIL_TOP + 2 * UNIT_WHEEL_R + 0.08;
  const lowFrom = ends[0].e.high ? ends[0].step : -archX;
  const lowTo = ends[1].e.high ? -ends[1].step : archX;
  g.add(box(lowTo - lowFrom, le - top, W, white, (lowFrom + lowTo) / 2, (top + le) / 2, 0));
  const cap = new THREE.Shape();
  cap.moveTo(-hw, le);
  for (const u of ICL_ROOF_US) cap.lineTo(u * hw, le + ICL.cab.lowRise * iclRoofLow(u));
  cap.lineTo(hw, le);
  sp.ends.forEach((e, end) => {
    if (e.kind !== 'gangway') return;
    const sgn = end === 0 ? -1 : 1;
    g.add(box(inner - archX, le - archTop, W, white, (sgn * (archX + inner)) / 2, (archTop + le) / 2, 0));
    const capM = mesh(new THREE.ShapeGeometry(cap).rotateY(Math.PI / 2), M.whiteD, sgn * inner, 0, 0);
    capM.castShadow = false;
    g.add(capM);
    g.add(box(0.06, le - lb - 0.3, 1.5, dark, sgn * (inner + 0.03), (lb + le) / 2, 0));
  });
}

/** The dark grey skirt below the low section, from each end's rounded step down (or its arch), curving in underneath in a quarter circle, closed by end plates. */
function addIclSkirt(k: IclCarCtx): void {
  const { g, ends, W, hw, lb, top, archX } = k;
  const from = (end: number) => {
    const E = ends[end];
    if (!E.e.high) return -archX;
    return E.step - E.s0 > 0.05 ? E.s0 : E.step;
  };
  const [sa, sb] = [from(0), -from(1)];
  const rr = top - lb;
  const skirtM = new THREE.MeshStandardMaterial({ color: ICL.skirt, roughness: 0.55, side: THREE.DoubleSide });
  for (const side of [-1, 1]) loft(g, [sa, sb], 11, (x, i) => {
    const th = (i / 10) * (Math.PI / 2);
    return [x, top - rr * Math.sin(th), side * (hw - rr * (1 - Math.cos(th)))];
  }, skirtM);
  g.add(box(sb - sa, 0.01, W - 2 * rr, skirtM, (sa + sb) / 2, lb, 0));
  for (const x of [sa, sb]) {
    const pm = mesh(iceSkirtSection(hw, top, rr), skirtM, x, 0, 0);
    pm.castShadow = false;
    g.add(pm);
  }
}

/**
 * The red stripe: at a high section's height there, dropping in an S (its end's drop) to run
 * below the low section's windows; drawn as strips between the gaps left for the lettering and logo.
 */
function addIclStripe(k: IclCarCtx): void {
  branded(k.g, (g) => iclStripe({ ...k, g }));
}
function iclStripe(k: IclCarCtx): void {
  const { c, sp, g, ends, hw, anyHigh, M } = k;
  const C = ICL.cab;
  const lowness = (x: number) => {
    let t = 1;
    sp.ends.forEach((e, end) => {
      if (e.drop) t = Math.min(t, smooth(fromEnd(c, end, x), e.drop[0], e.drop[1]));
    });
    return t;
  };
  const edge = (kk: number, x: number) => C.stripe[kk] + (C.lowStripe[kk] - C.stripe[kk]) * lowness(x);
  const [fa, fb] = [ends[0].face, -ends[1].face];
  const N = anyHigh ? 160 : 1;
  const cuts = [fa, ...addIclStripeBreaks(k).flat().sort((p, q) => p - q), fb];
  for (let s2 = 0; s2 < cuts.length; s2 += 2) {
    const [x0, x1] = [cuts[s2], cuts[s2 + 1]];
    if (x1 - x0 < 0.01) continue;
    const n = Math.max(1, Math.ceil((N * (x1 - x0)) / (fb - fa)));
    for (const side of [-1, 1]) {
      const pos: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i <= n; i++) {
        const x = x0 + ((x1 - x0) * i) / n;
        pos.push(x, railY(edge(0, x)), side * (hw + 0.006), x, railY(edge(1, x)), side * (hw + 0.006));
        if (i) idx.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1);
      }
      g.add(meshFrom(pos, idx, M.redM));
    }
  }
}

/** The lettering in grey on the stripe at each cab end's high section, and the logo in the middle of its low stretch; returns the gaps (from, to) they leave in the stripe. */
function addIclStripeBreaks(k: IclCarCtx): number[][] {
  const { sp, g, ends, hw, at } = k;
  const C = ICL.cab;
  const [fa, fb] = [ends[0].face, -ends[1].face];
  const cabsAt = ends.flatMap((E, end) => (E.cab ? [toCar(end, at(ICL.lettering.at))] : []));
  const lowA = sp.ends[0].drop ? at(sp.ends[0].drop[1]) : fa;
  const lowB = sp.ends[1].drop ? toCar(1, at(sp.ends[1].drop[1])) : fb;
  const logoAt = (lowA + lowB) / 2;
  const lettering = cabsAt.length > 0 && !!stock.lettering;
  const gaps: number[][] = [];
  const L = ICL.lettering;
  const G = ICL.stripeLogo;
  const half = lettering ? addIclLettering(g, letterFont(), cabsAt, railY((C.stripe[0] + C.stripe[1]) / 2), hw + 0.012, L.maxW) : null;
  if (half !== null) for (const xc of cabsAt) gaps.push([xc - half - L.gap, xc + half + L.gap]);
  if (!stock.emblem) return gaps;
  // Its plate as wide as dbLogo makes it.
  const pad = G.h * 0.22;
  const text = letterGeometry(letterFont(), stock.emblem, { capHeight: G.h * 0.6, depth: 0.003, tracking: 0.02, maxWidth: G.maxW - 2 * pad });
  if (!text) return gaps;
  text.computeBoundingBox();
  const tb = text.boundingBox!;
  text.dispose();
  const w = THREE.MathUtils.clamp(tb.max.x - tb.min.x + 2 * pad, G.h * 1.45, G.maxW);
  const yc = railY((C.lowStripe[0] + C.lowStripe[1]) / 2);
  for (const side of [1, -1]) dbLogo(g, new THREE.Vector3(logoAt, yc, side * (hw + 0.008)), new THREE.Vector3(0, 0, side), G.h, stock.emblem, G.maxW);
  gaps.push([logoAt - w / 2 - L.gap, logoAt + w / 2 + L.gap]);
  return gaps;
}

/** Grilles on the middle-height roof's sloping sides (ICL.roofGrille), all along x0..x1. */
function addIclRoofGrille(k: IclCarCtx, x0: number, x1: number): void {
  const { g, hw, roofH } = k;
  const [ua, ub] = ICL.roofGrille;
  const xm = (x0 + x1) / 2;
  const len = Math.abs(x1 - x0) - 0.1;
  if (len <= 0.3) return;
  const [za, ya] = [ua * hw, roofH(xm, ua * hw)];
  const [zb, yb] = [ub * hw, roofH(xm, ub * hw)];
  const span = Math.hypot(zb - za, ya - yb);
  const lean = Math.atan2(zb - za, ya - yb); // from upright
  const slats = { n: Math.max(3, Math.round(span / 0.05)), h: 0.012, out: 0.003 };
  addRoofGrilles(g, xm, (ya + yb) / 2, (za + zb) / 2, len, span, -(Math.PI / 2 - lean), 0.008, slats, mat(0xd5d8db, { roughness: 0.6, side: THREE.DoubleSide }), mat(0xa4a9ae, { roughness: 0.6, side: THREE.DoubleSide }));
}

/** A strip of windows on one side: its panes (glass from, to: local x; glass bottom, top) in one black border, ICL.cab.stripBorder round them. */
function addPaneBand(k: IclCarCtx, parent: THREE.Object3D, xs: number[][], gy0: number, gy1: number, side: number): void {
  const inset = ICL.cab.stripBorder;
  const all = xs.flat();
  const [xa, xb] = [Math.min(...all) - inset, Math.max(...all) + inset];
  const [y0, y1] = [railY(gy0) - inset, railY(gy1) + inset];
  const f = flatOn(parent, k.hw);
  f(roundedRectGeo(xb - xa, y1 - y0, 0.12), k.M.bandM, (xa + xb) / 2, (y0 + y1) / 2, side, 0.011);
  for (const [p0, p1] of xs) f(roundedRectGeo(Math.abs(p1 - p0), gy1 - gy0, 0.08), k.M.glass, (p0 + p1) / 2, railY((gy0 + gy1) / 2), side, 0.015);
}

/**
 * A passenger door (from, to from end A) on one side: a black frame open at the bottom, its outer
 * top corners rounded, its top bent onto the roof's shoulder above the eaves; a square window.
 */
function addFramedDoor(k: IclCarCtx, e0: number, e1: number, side: number): void {
  const { g, hw, at, top, roofH, M } = k;
  const C = ICL.cab;
  const flat = flatOn(g, hw);
  const dw = e1 - e0;
  const dx = at((e0 + e1) / 2);
  const dT = railY(C.endDoorTop);
  const F = C.endDoorFrame;
  const o = dw / 2 + F.side;
  const i = dw / 2;
  const ft = dT + F.top;
  const inFrame = (u: number, h: number) => {
    const a = Math.abs(u);
    if (a > o || h > ft || h < top) return false;
    if (a < i && h < dT) return false;
    if (a > o - F.r && h > ft - F.r) return Math.hypot(a - (o - F.r), h - (ft - F.r)) <= F.r;
    return true;
  };
  // How far out the body is at x at height h: the side, or the roof's shoulder above it.
  const outAt = (x: number, h: number) => {
    if (h <= roofH(x, hw)) return hw;
    const [lo, hi] = bisect(0, hw, (w) => roofH(x, w) > h, 24);
    return (lo + hi) / 2;
  };
  const g0 = dT - 0.01;
  for (const e of [-1, 1]) flat(new THREE.PlaneGeometry(F.side, g0 - top), M.frameM, dx + e * (i + F.side / 2), (top + g0) / 2, side, 0.012);
  const nu = Math.ceil((2 * o) / 0.005);
  const nh = Math.ceil((ft - g0) / 0.005);
  const pos: number[] = [];
  const idx: number[] = [];
  const vert = new Map<string, number>();
  const vertexAt = (iu: number, ih: number) => {
    const key = iu + ',' + ih;
    let n = vert.get(key);
    if (n === undefined) {
      const u = -o + (2 * o * iu) / nu;
      const h = g0 + ((ft - g0) * ih) / nh;
      const x = dx + u;
      pos.push(x, h, side * (outAt(x, h) + 0.012));
      n = pos.length / 3 - 1;
      vert.set(key, n);
    }
    return n;
  };
  for (let iu = 0; iu < nu; iu++) for (let ih = 0; ih < nh; ih++) {
    const uc = -o + (2 * o * (iu + 0.5)) / nu;
    const hc = g0 + ((ft - g0) * (ih + 0.5)) / nh;
    if (!inFrame(uc, hc)) continue;
    const [a, b, c2, d2] = [vertexAt(iu, ih), vertexAt(iu + 1, ih), vertexAt(iu + 1, ih + 1), vertexAt(iu, ih + 1)];
    if (side > 0) idx.push(a, b, c2, a, c2, d2);
    else idx.push(a, c2, b, a, d2, c2);
  }
  g.add(meshFrom(pos, idx, M.frameM));
  const [ww, wy0, wy1] = C.endDoorWin;
  const b = ICL.windowBorder;
  flat(new THREE.PlaneGeometry(ww + 2 * b, wy1 - wy0 + 2 * b), ICL_MATS.border, dx, railY((wy0 + wy1) / 2), side, 0.014);
  flat(new THREE.PlaneGeometry(ww, wy1 - wy0), M.glass, dx, railY((wy0 + wy1) / 2), side, 0.016);
}

/**
 * End `end`'s own parts, if it has a full-height section, built as end A's in a group turned round
 * for end B: that section with its window strip, a hood or a cab (with its nose and a box under
 * it), and the step down behind its bogie. Returns its middle-height roof stretch (car x), if any.
 */
function addIclEnd(k: IclCarCtx, E: IclEndAt, end: number, index: number, buffers: SideBuffer[]): number[][] {
  const { c, g, W, at, le, top } = k;
  const { e, cab, hood, flankStart, face, bx, step } = E;
  if (!e.high) return [];
  const D = consist.dim;
  const C = ICL.cab;
  const eg = new THREE.Group();
  if (end === 1) eg.rotation.y = Math.PI;
  g.add(eg);
  eg.add(box(step - face, le - D.bodyBottom, W, ICL_MATS.white, (face + step) / 2, (D.bodyBottom + le) / 2, 0));
  for (const side of [-1, 1]) addPaneBand(k, eg, e.high.win.map(([a, b]) => [at(a), at(b)]), C.highY[0], C.highY[1], side);
  const [m0, m1] = [toCar(end, at(e.high.roofSteps[1])), toCar(end, at(Math.min(e.high.roofSteps[2], c.len - D.jointGap / 2 - 0.7)))];
  if (hood) {
    addIclHood(k, eg, E);
    addIclHoodUnderframe(k, eg, E, buffers);
  }
  // At a cab, a box under it against the nose: half the room ahead of the bogie.
  const clear = endWheelbase() / 2 + UNIT_WHEEL_R + 0.15;
  const boxL = (bx - clear - flankStart) / 2;
  if (cab && boxL > 0.05) eg.add(box(boxL, 0.38, W - 0.08, ICL_MATS.dark, flankStart + boxL / 2, top - 0.19, 0));
  addIclStepDown(k, eg, E);
  if (cab) {
    addIclCabSides(eg, at, k.hw, { door: C.cabDoor, win: C.cabWin, ladder: C.ladder }, ICL_MATS);
    buildNose(eg, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index), bogieIn: e.high.bogie, skirtTo: C.greyTop, stripe: C.stripe, skirtBack: C.skirtBack });
  }
  return [[Math.min(m0, m1), Math.max(m0, m1)]];
}

/**
 * The hood towards the locomotive: narrowing and dropping out to its end, its walls thinning, its
 * bottom edge a 45° diagonal; dark inside, the dark face set back under it; the stripe along it.
 */
function addIclHood(k: IclCarCtx, eg: THREE.Group, E: IclEndAt): void {
  const { hw, M } = k;
  const { flankStart, ov, face } = E;
  const D = consist.dim;
  const bb = D.bodyBottom;
  const H = ICL.hood;
  const us = ICL_ROOF_US;
  const ring = (sv: number, inside: boolean): [number, number][] => {
    const t = inside ? H.thick[0] + (H.thick[1] - H.thick[0]) * sv : 0;
    const w = hw - H.narrow * sv - t;
    const eh = D.eaves - H.drop * sv - t;
    const yb = bb + ov * sv;
    const pts: [number, number][] = [[-w, yb]];
    for (const u of us) pts.push([u * w, eh + D.roofRise * iclRoofHigh(u)]);
    pts.push([w, yb]);
    return pts;
  };
  const ss = Array.from({ length: 13 }, (_, i) => i / 12);
  const cols = ring(0, false).length;
  const darkD = new THREE.MeshStandardMaterial({ color: 0x2f3236, roughness: 0.6, side: THREE.DoubleSide });
  for (const inside of [false, true]) loft(eg, ss, cols, (sv, j) => {
    const [z, yy] = ring(sv, inside)[j];
    return [face - ov * sv, yy, z];
  }, inside ? darkD : M.whiteD);
  loft(eg, [0, 1], cols, (kk, j) => {
    const [z, yy] = ring(1, kk > 0)[j];
    return [flankStart, yy, z];
  }, M.whiteD);
  for (const j of [0, cols - 1]) loft(eg, ss, 2, (sv, kk) => {
    const [z, yy] = ring(sv, kk > 0)[j];
    return [face - ov * sv, yy, z];
  }, M.whiteD);
  const t0 = H.thick[0];
  const fe = new THREE.Shape();
  fe.moveTo(-hw + t0, bb);
  fe.lineTo(hw - t0, bb);
  for (const u of [...us].reverse()) fe.lineTo(u * (hw - t0), D.eaves - t0 + D.roofRise * iclRoofHigh(u));
  const feM = mesh(new THREE.ShapeGeometry(fe).rotateY(Math.PI / 2), darkD, face - 0.006, 0, 0); // just proud of the body's end, which lies on the same plane
  feM.castShadow = false;
  eg.add(feM);
  const [st0, st1] = ICL.cab.stripe.map(railY);
  const sEnd = THREE.MathUtils.clamp((st1 - bb) / ov, 0, 1);
  const sKink = THREE.MathUtils.clamp((st0 - bb) / ov, 0, sEnd);
  const sv3 = [0, sKink, sEnd].filter((v, i, a) => i === 0 || v > a[i - 1] + 1e-4);
  for (const side of [-1, 1]) {
    const pos: number[] = [];
    const idx: number[] = [];
    sv3.forEach((sv, i) => {
      const x = face - ov * sv;
      const z = side * (hw - H.narrow * sv + 0.006);
      pos.push(x, Math.max(st0, bb + ov * sv), z, x, st1, z);
      if (i) idx.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1);
    });
    eg.add(meshFrom(pos, idx, M.redM));
  }
}

/**
 * Under the hood a dark grey skirt in two steps, and the buffers, sprung: placeTrain pushes them in
 * where the locomotive's heads would meet them, the inner pair on a curve.
 */
function addIclHoodUnderframe(k: IclCarCtx, eg: THREE.Group, E: IclEndAt, buffers: SideBuffer[]): void {
  const { hw, at } = k;
  const { flankStart } = E;
  const C = ICL.cab;
  const bb = consist.dim.bodyBottom;
  const skirtM = mat(ICL.skirt, { roughness: 0.6 });
  for (const [d0, d1, zb] of C.endSkirt) {
    const sh = new THREE.Shape();
    sh.moveTo(-hw, bb + 0.01);
    sh.lineTo(hw, bb + 0.01);
    sh.lineTo(hw - C.endSkirtIn, railY(zb));
    sh.lineTo(-hw + C.endSkirtIn, railY(zb));
    eg.add(mesh(new THREE.ExtrudeGeometry(sh, { depth: d1 - d0, bevelEnabled: false }).rotateY(Math.PI / 2), skirtM, at(d0), 0, 0));
  }
  const hx = flankStart + 0.22;
  const hb = at(C.endSkirt[0][0]);
  // Its end faces -x here, before the car is turned round.
  buffers.push(...addPlateBuffers(eg, -1, hb, hx, flankStart, ICL_MATS.dark, mat(ICL.grey, { roughness: 0.5 })));
}

/** Behind the bogie the step down: its upright front at s0 rounding over, concave, into the wheel arch's ceiling. */
function addIclStepDown(k: IclCarCtx, eg: THREE.Group, E: IclEndAt): void {
  const { W, hw, top } = k;
  const { s0, step } = E;
  if (step - s0 <= 0.05) return;
  const bb = consist.dim.bodyBottom;
  const rf = bb - top;
  const prof = new THREE.Shape();
  prof.moveTo(s0, top);
  prof.lineTo(step, top);
  prof.lineTo(step, bb);
  prof.lineTo(s0 - rf, bb);
  for (let i = 1; i <= 16; i++) {
    const th = (Math.PI / 2) * (1 - i / 16);
    prof.lineTo(s0 - rf + rf * Math.cos(th), bb - rf + rf * Math.sin(th));
  }
  const fillet = mesh(new THREE.ExtrudeGeometry(prof, { depth: W, bevelEnabled: false, curveSegments: 16 }).translate(0, 0, -hw), ICL_MATS.white);
  fillet.castShadow = false; // its upright end otherwise shades itself in stripes
  eg.add(fillet);
}
/**
 * A car's bogies: one under each full-height section, placed with bogie(x); the single (Talgo)
 * axle on each gangway is a wheelset of its own (talgoSets). Returns the pivots in from the front
 * and back, or null for the locomotive (its usual bogies).
 */
function iclBogies(c: UnitCar, bogie: (x: number) => void): { front: number; back: number } | null {
  if (c.role === 'power') return null;
  const sp = iclSpec(c);
  const ends = { front: c.len / 2, back: c.len / 2 };
  const aFront = iclAFront(sp);
  sp.ends.forEach((e, k) => {
    if (!e.high) return;
    const atFront = (k === 0) === aFront;
    const inE = c.len / 2 - e.high.bogie;
    bogie(atFront ? inE : -inE);
    if (atFront) ends.front = inE;
    else ends.back = inE;
  });
  return ends;
}

/** The ICE L's locomotive (Talgo Travca). */
function makeIceLLoco(c: UnitCar, index: number): Car {
  const D = consist.dim;
  const g = new THREE.Group();
  const W = D.width;
  const bb = D.bodyBottom;
  const y = (h: number) => RAIL_TOP + h;
  const M = ICL_MATS;
  const { dark, white } = M;
  const [xa, xb] = unitBody(c);
  const sa = xa + noseRound() - 0.01;
  const sb = xb - noseRound() + 0.01;
  const sideL = sb - sa;
  g.add(box(sideL, D.eaves - bb, W, white, (sa + sb) / 2, (bb + D.eaves) / 2, 0));
  // The lettering in the middle of each side breaks the stripe, shrinking to fit between the cab doors.
  const stripeBox = (x0: number, x1: number) => box(x1 - x0, y(ICL.stripe[1]) - y(ICL.stripe[0]), W + 0.012, mat(ICL.red, { roughness: 0.45 }), (x0 + x1) / 2, (y(ICL.stripe[0]) + y(ICL.stripe[1])) / 2, 0);
  branded(g, (b) => {
    const half = stock.lettering ? addIclLettering(b, letterFont(), [0], y((ICL.stripe[0] + ICL.stripe[1]) / 2), W / 2 + 0.012, c.len - 2 * ICL.door[1] - 1.0) : null;
    if (half === null) b.add(stripeBox(sa - 0.005, sb + 0.005));
    else b.add(stripeBox(sa - 0.005, -half - ICL.lettering.gap), stripeBox(half + ICL.lettering.gap, sb + 0.005));
  });
  {
    const us = ICL_ROOF_US;
    const L = xb - xa;
    const pos: number[] = [];
    const idx: number[] = [];
    us.forEach((u, i) => {
      const h = D.roofRise * iclRoofHigh(u);
      pos.push(-L / 2, h, (u * W) / 2, L / 2, h, (u * W) / 2);
      if (i) idx.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1);
    });
    const roof = new THREE.BufferGeometry();
    roof.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    roof.setIndex(idx);
    curveRoofEnd(roof, L / 2, -1, W / 2, noseRound(), false, iclRound);
    curveRoofEnd(roof, -L / 2, 1, W / 2, noseRound(), false, iclRound);
    g.add(mesh(roof, white, (xa + xb) / 2, D.eaves, 0));
  }
  // The dark underframe below the body, open over the bogies.
  {
    const clear = endWheelbase() / 2 + UNIT_WHEEL_R + 0.15;
    const fB = c.len / 2 - consist.endBogie;
    // Under each cab, as on the driving trailer, a box half the room ahead of the bogie, against the nose.
    if (2 * (fB - clear) > 0.05) g.add(box(2 * (fB - clear), 0.38, W - 0.08, dark, 0, bb - 0.19, 0));
    const endL = (sb - (fB + clear)) / 2;
    if (endL > 0.05) for (const e of [-1, 1]) g.add(box(endL, 0.38, W - 0.08, dark, e * (sb - endL / 2), y(ICL.cab.greyTop) - 0.19, 0));
  }
  for (const e of [-1, 1]) addIclCabSides(g, (d) => e * (c.len / 2 - d), W / 2, { door: ICL.door, win: ICL.sideWin, ladder: ICL.ladder }, M);
  // Its sides reach lower than the cars', between the noses' skirts.
  {
    const x0 = -(c.len / 2 - ICL.skirtBack);
    const x1 = c.len / 2 - ICL.skirtBack;
    g.add(box(x1 - x0, bb - y(ICL.locoBottom) + 0.01, W, white, 0, (bb + y(ICL.locoBottom)) / 2, 0));
  }
  // Long grilles along the top of the sides, either side of the middle.
  {
    // On the roof's shoulder, leaning in with it.
    const across = (h: number) => {
      // How far out the roof's section is at height h above the rails.
      const [lo, hi] = bisect(0, 1, (u) => D.eaves + D.roofRise * iclRoofHigh(u) > y(h));
      return ((lo + hi) / 2) * (W / 2);
    };
    const [zb, zt] = [across(3.08), across(3.43)];
    const span = Math.hypot(zb - zt, 0.35);
    const lean = Math.atan2(zb - zt, 0.35);
    const panelM = mat(0xd5d8db, { roughness: 0.6, ...bias(2) });
    const slatM = mat(0xa4a9ae, { roughness: 0.6, ...bias(3) });
    for (const e of [-1, 1]) addRoofGrilles(g, e * 3.6, y(3.255), (zb + zt) / 2 + 0.012, 5.6, span, -lean, 0, { n: 7, h: 0.018, out: 0.002 }, panelM, slatM);
  }
  const roofTop = D.eaves + D.roofRise;
  if (c.pantoFront) addUnitPantograph(g, c.len / 2 - 4.2, -1, c.pantoFront === 'raised', roofTop - 0.04);
  if (c.pantoRear) addUnitPantograph(g, -(c.len / 2 - 4.2), 1, c.pantoRear === 'raised', roofTop - 0.04);
  buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false, skirtTo: ICL.cab.greyTop, skirtBack: ICL.skirtBack });
  const rear = buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index), skirtTo: ICL.cab.greyTop, skirtBack: ICL.skirtBack });
  return { ...unitRunningGear(g, c, dark), rearBuffers: rear.buffers };
}


/** The ICE L's locomotive's profile: upright to just below the windscreen, leaning back about 33° to near the roof, then rounding over into it. */
function iclProfile(f: NoseFrame): THREE.Curve<THREE.Vector2> {
  const { xF, xR, bb, eavesN, dir, D } = f;
  const B0 = new THREE.Vector2(xF, RAIL_TOP + ICL.leanFrom);
  const yS = RAIL_TOP + ICL.leanTop;
  const C0 = new THREE.Vector2(xF - dir * ICL.leanSlope * (yS - B0.y), yS);
  // In the middle all the way up to the roof's top; towards the sides the band above C0 is
  // squeezed down to the roof's arch (ICEL_NOSE.lift), only ever flatter, so never hollow.
  const top = eavesN + D.roofRise;
  // The rounding over the corner Q where the lean, carried on, meets the roof's top: its first
  // handle on the lean's line, so there's no sudden bend where the lean ends.
  const Q = new THREE.Vector2(C0.x - dir * ICL.leanSlope * (top - C0.y), top);
  const E = new THREE.Vector2(xR, top);
  const path = new THREE.CurvePath<THREE.Vector2>();
  path.add(new THREE.LineCurve(new THREE.Vector2(xF, bb), B0));
  path.add(new THREE.LineCurve(B0, C0));
  path.add(new THREE.CubicBezierCurve(C0, C0.clone().lerp(Q, 0.5), Q.clone(), E));
  return path;
}
function iclFront(c: NoseCtx): void {
  const { g, W, D, dir, glass, surf, tAtY, patch } = c;
  const yy = (h: number) => RAIL_TOP + h;
  const black = mat(0x15171a, { roughness: 0.45 });
  // The border's top a margin below the nose's own top, so it follows the roof's arch down
  // towards the sides and stays on the front.
  const B = ICL.border;
  const [g0, g1] = ICL.pane;
  const borderTop = (u: number) => D.eaves + D.roofRise * iclRoofHigh(u) - B.topMargin;
  patch((u) => tAtY(u, yy(B.bottom)), (u) => tAtY(u, borderTop(u)), -ICL_FRONT_FLAT, ICL_FRONT_FLAT, 0.01, black);
  const gu = ICL_FRONT_FLAT - B.side / (W / 2);
  patch((u) => tAtY(u, yy(g0)), (u) => tAtY(u, Math.min(yy(g1), borderTop(u) - B.side)), -gu, gu, 0.014, glass);
  patch((u) => tAtY(u, yy(g0)), (u) => tAtY(u, yy(g1)), -0.015, 0.015, 0.018, black);
  {
    // The grille: a flat trapezium just proud of the upright, flat part of the front.
    const [h0, h1, r0, r1] = ICL.grille;
    const sh = new THREE.Shape();
    sh.moveTo(-h0, r0);
    sh.lineTo(h0, r0);
    sh.lineTo(h1, r1);
    sh.lineTo(-h1, r1);
    sh.closePath();
    const tr = mesh(new THREE.ShapeGeometry(sh).rotateY(dir > 0 ? Math.PI / 2 : -Math.PI / 2), black);
    tr.position.set(surf(tAtY(0, yy((r0 + r1) / 2)), 0).x + dir * 0.01, RAIL_TOP, 0);
    g.add(tr);
  }
  patch(() => 0, (u) => tAtY(u, yy(ICL.recess[1])), -ICL.recess[0], ICL.recess[0], 0.01, mat(0x2a2d30, { roughness: 0.7 }));
}
function iclLamps(c: NoseCtx): void {
  const { g, o, surf, normal, tAtY } = c;
  for (const e of [-1, 1]) {
    // A rounded rectangular housing each side of the grille.
    const u = e * ICL.lampU;
    const t = tAtY(u, RAIL_TOP + ICL.lampY);
    const p = surf(t, u);
    const n = normal(t, u);
    const xAxis = new THREE.Vector3(0, 1, 0).cross(n).normalize();
    const yAxis = n.clone().cross(xAxis).normalize();
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, yAxis, n));
    const housing = mesh(roundedRectGeo(0.34, 0.2, 0.06), mat(0x2a2d30, { roughness: 0.4 }));
    housing.position.copy(p).addScaledVector(n, 0.012);
    housing.quaternion.copy(q);
    g.add(housing);
    // A white lamp outboard, a red one inboard: lit at the front / rear of the train.
    const out = xAxis.clone().multiplyScalar(Math.sign(xAxis.z) === Math.sign(e) ? 1 : -1);
    for (const [off, kind, lit] of [[0.075, 'white', o.frontOfTrain], [-0.075, 'red', o.rearOfTrain]] as const) {
      const glow = mesh(roundedRectGeo(0.12, 0.13, 0.04), lampMaterial(kind, lit));
      glow.position.copy(p).addScaledVector(n, 0.016).addScaledVector(out, off);
      glow.quaternion.copy(q);
      g.add(glow);
    }
  }
  {
    // The round white lamp in the middle above the windscreen, lit at the front of the train.
    const [hy, rl] = ICL.topLamp;
    const t = tAtY(0, RAIL_TOP + hy);
    const p = surf(t, 0);
    const n = normal(t, 0);
    const ring = mesh(new THREE.CircleGeometry(rl + 0.025, 24), mat(0x2a2d30, { roughness: 0.4 }));
    ring.position.copy(p).addScaledVector(n, 0.014);
    ring.lookAt(ring.position.clone().add(n));
    g.add(ring);
    const lamp = mesh(new THREE.CircleGeometry(rl, 24), lampMaterial('white', o.frontOfTrain));
    lamp.position.copy(p).addScaledVector(n, 0.018);
    lamp.lookAt(lamp.position.clone().add(n));
    g.add(lamp);
  }
}
/** A buffer beam below the front, two buffers with broad plates, a screw coupling. */
function iclCoupler(c: NoseCtx): void {
  const { g, W, bb, xF, dir, dark } = c;
  const beamTop = bb + 0.02;
  const beamBot = RAIL_TOP + 0.85;
  // The beam's front 0.1 ahead of the nose's tip, the buffer housings out to 0.22, the heads' faces 0.46 ahead.
  g.add(box(0.35, beamTop - beamBot, W - 0.25, dark, xF - dir * 0.075, (beamTop + beamBot) / 2, 0));
  c.buffers = addPlateBuffers(g, dir, xF + dir * 0.1, xF + dir * 0.22, xF + dir * 0.46, dark, mat(ICL.grey, { roughness: 0.5 }));
  for (const b of c.buffers) b.head.castShadow = true;
  addHangingCoupling(g, xF + dir * 0.35, dir);
}
/** The skirt (where skirtTo is given): down to the grey band's top, ending in a 45° diagonal closed by a sloping plate; the dark recess carried on down its middle. */
function iclSkirt(c: NoseCtx): void {
  const { g, W, bb, dir, o } = c;
  if (o.skirtTo === undefined) return;
  const SKIRT_H = bb - (RAIL_TOP + o.skirtTo);
  const slant = SKIRT_H;
  const flankX = skirtFlankX(c);
  plainSkirt(c, SKIRT_H, ICL.white, slant, flankX);
  const hw0 = W / 2 - 0.002;
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute([
    flankX, bb + 0.02, -hw0, flankX, bb + 0.02, hw0,
    flankX + dir * slant, bb - SKIRT_H, -hw0, flankX + dir * slant, bb - SKIRT_H, hw0,
  ], 3));
  pg.setIndex([0, 1, 2, 1, 3, 2]);
  pg.computeVertexNormals();
  const pm = mesh(pg, mat(ICL.white, { roughness: 0.5, side: THREE.DoubleSide }));
  pm.castShadow = false;
  g.add(pm);
  skirtStrip(c, ICL.recess[0], bb - SKIRT_H, mat(0x2a2d30, { roughness: 0.7, side: THREE.DoubleSide }));
}
/** The screw coupling between the locomotive and the end car. */
function iclDrawbars(): Drawbar[] {
  return consist.unitCars.flatMap((c, k) => (k < consist.unitCars.length - 1 && c.role === 'power' ? [{ mesh: mesh(new THREE.BoxGeometry(0.2, 0.18, 1), mat(0x2a2e31, { roughness: 0.8 })), k, inA: -0.05 /* from inside the buffer beam, whose front is 0.1 ahead of the nose */, inB: consist.unitCars[k + 1].role === 'endCar' ? ICL.endOverhang : -0.2, y: COUPLING_Y }] : []));
}

export const ICEL: UnitType = {
  driverWindow: () => (ICL.door[0] + ICL.door[1]) / 2,
  powerSupply: 'overhead', nose: ICEL_NOSE, spec: ICEL_SPEC, form: icelFormation, cabBody: () => 2.0, endWheelbase: 2.6, unitGap: 0.48, bogies: iclBogies, drawbars: iclDrawbars, gangwayAxles: ICL.dark,
  joint: () => [RAIL_TOP + ICL.cab.greyTop, RAIL_TOP + ICL.cab.lowEaves + 0.1], build: (c, i) => (c.role === 'power' ? makeIceLLoco(c, i) : makeIceLCar(c, i)), doors: iclDoors,
};
