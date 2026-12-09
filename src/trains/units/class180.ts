import * as THREE from 'three';
import { letterFont, letterGeometry } from '../../wallLetters';
import { stock } from '../../stock';
import { bias, bisect, box, flatOn, mat, mesh, meshFrom } from '../../util';
import { RAIL_TOP } from '../../railway';
import type { Car, CarEnds, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { BAND_GLASS, RJ } from '../liveries';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { archRound, fillWindows, lampMaterial, lampOn, roundedRectGeo } from '../kit/parts';
import { addGangwaySurround, COACH_ROOF, GANGWAY } from '../kit/carriage';
import { addDbLogo, addFittedLetters, branded } from '../kit/lettering';
import { bogieInset, flirtUnits, UNIT_WHEEL_R, unitBody, unitRun, unitRunningGear, type UnitSpec } from '../kit/units';
import { gridFill, sealed } from '../kit/fill';
import { buildNose, type NoseCtx, type NoseFrame, type NoseType, plainSkirt, skirtStrip } from '../kit/nose';

/**
 * The Class 180 Adelante: a diesel unit of five cars, each on two bogies of its own, on the Mark 3
 * coach's section. Heights above the rails; lengths along a car from its body's end (or the nose's
 * tip). Measured off a side diagram where not marked.
 */
export const C180 = {
  blue: 0x003363, pink: 0xff006a, yellow: 0xffdc00, roof: 0x1c1b1a, under: 0x3e3e3e, step: 0x2a2a2a,
  /** The section (unverified: the Mark 3's, measured off a drawing): its top, the roof's arc's radius (centred on the middle), how far the sides lean in above the windows' bottom (radians), the shoulder's fillet between them, how far in the body's bottom edge is from the widest point. */
  top: 3.77, roofR: 1.76, lean: (2.7 * Math.PI) / 180, shoulderR: 0.4, tuck: 0.2,
  /** The body's bottom; the dark roof's lower edge. */
  bottom: 1.08,
  /** The side windows (bottom, top), their target width and the pillars between, their corners' radius; the thin black border round them and the doors' windows (unverified). */
  win: [2.22, 2.94], window: 1.45, pillar: 0.42, winR: 0.18, winBorder: 0.025,
  /** The doors: width, bottom, top; their window (width, bottom, top). */
  door: { w: 1.14, y: [1.2, 3.43], pane: { w: 0.54, y: [2.15, 2.94] } },
  /** At a joint end: the door's middle and the first window's start from the body's end. */
  joint: { door: 1.24, windows: 3.7 },
  /** At a cab end, from the tip: the cab door's middle and width (unverified), the first window's start, the small cab window (from, to; bottom; its corners' radius). */
  cab: { door: 4.12, doorW: 1.0, windows: 6.32, window: [2.4, 2.65], windowBottom: 2.53, windowR: 0.04 },
  /** The nose's side profile down its middle: (setback from the tip, height) points, the body's bottom first. */
  profile: [[0, 1.3], [0.1, 1.66], [0.26, 1.96], [0.6, 2.42], [1.0, 2.86], [1.3, 3.17], [1.6, 3.39], [1.9, 3.57], [2.2, 3.69], [2.5, 3.77]] as [number, number][],
  /**
   * The front: the windscreen (bottom in the middle, top; its width, its sides upright: as wide all
   * the way down),
   * how much higher its bottom is at its sides (a V), the black border under it, its middle
   * pillar's half-width (a share); how sharp the ridge down the nose's middle is (the share of its
   * rounding in plan that's straight from the middle out: a V); the yellow's bottom edge, the
   * coupler's black box below it as wide as the yellow between the lamps.
   */
  front: { screen: [2.17, 3.15], screenW: 2.0, rise: 0.16, border: 0.1, pillarU: 0.025, ridge: 0.15, yellowBottom: 1.25 },
  /**
   * The lamps: a black glass cover on each lower corner, from `inner` across (a share of the nose's
   * half-width) round onto the corner, from `bottom` up to `below` under the windscreen's border (at
   * its outer end): its top straight, falling inwards as steeply as the windscreen's bottom; its
   * inner side straight, meeting the bottom square; its outer side sweeping down and in to the
   * bottom in a quarter ellipse, the bottom `foot` (a share) as wide as the top. Behind the glass
   * the headlight (a pale ring round it) low down and inboard, the tail light higher and further
   * out: each its place across the cover's top (a share) and up it (a share), its radius.
   * Above the windscreen, in the middle, one more headlight in a round housing: its height (a share
   * of the way from the windscreen's top to the roof's), the housing's radius and the lamp's.
   */
  lamps: { top: { up: 0.45, housing: 0.13, r: 0.075 }, inner: 0.6, bottom: 1.4, below: 0.08, foot: 0.15, head: { across: 0.3, up: 0.38, r: 0.075, ring: 0.11 }, tail: { across: 0.62, up: 0.62, r: 0.04 } },
  /** The windscreen's middle pillar. */
  silver: 0xc8ccd0,
  /** The skirt's bottom under the nose. */
  skirtBottom: 0.38,
  /** The underframe's bottom; the steps under the doors' thickness (their top the doors' bottom). */
  underBottom: 0.3, stepH: 0.08,
  /** The bogies' wheelbase (unverified) and their centres apart on a middle car (the Mark 3's). */
  wheelbase: 2.6, bogieCentres: 16.0,
  /**
   * The gangways: surrounds as the coaches' on the cars' ends, from the floor (unverified) up to as
   * far below the roof's top as the coaches' are.
   */
  gangway: { ...GANGWAY, bottom: 1.2, top: 3.77 - (COACH_ROOF.eaves + COACH_ROOF.rise - GANGWAY.top) },
  /** A middle car's length. */
  /** How far the nose rounds back in plan at its widest. */
  planRound: 0.6, // unverified
  middle: 23.03,
};

export const yAt = (h: number) => RAIL_TOP + h;
export const HW = 2.73 / 2;

/**
 * The section's pieces, heights above the rails: below the widest point an arc (radius lowR,
 * tangent to the leaning side at the windows' bottom, its bottom edge C180.tuck in), the leaning
 * side, the shoulder's fillet (tangent to the side and the roof's arc), the roof's arc.
 */
export const SECTION = (() => {
  const { lean: a, roofR: Rr, shoulderR: Rs, tuck, top: H } = C180;
  const yWB = C180.win[0];
  const s = Math.sin(a);
  // The lower arc's radius R: (H1 − R·s)² = 2·R·tuck − tuck², H1 the windows' bottom over the body's bottom (the smaller root)
  const H1 = yWB - C180.bottom;
  const b = 2 * H1 * s + 2 * tuck;
  const lowR = (b - Math.sqrt(b * b - 4 * s * s * (H1 * H1 + tuck * tuck))) / (2 * s * s);
  const yWide = yWB - lowR * s;
  const xWB = HW - lowR * (1 - Math.cos(a));
  // The fillet's centre: Rs in from the side's line (outward normal n = (cos a, sin a)), Rr − Rs from the roof's centre
  const yO = H - Rr;
  const d = Math.cos(a) * xWB + s * yWB;
  const phi = a + Math.acos((d - Rs - s * yO) / (Rr - Rs));
  const cx = (Rr - Rs) * Math.cos(phi);
  const cy = yO + (Rr - Rs) * Math.sin(phi);
  return { lowR, yWide, yWB, xWB, yO, cx, cy, ySide: cy + Rs * s, yRoof: yO + Rr * Math.sin(phi) };
})();

/** The body's half-width at height y (above the rails' top). */
export function hwAt(y: number): number {
  const h = y - RAIL_TOP;
  const S = SECTION;
  if (h <= S.yWB) return HW - S.lowR + Math.sqrt(Math.max(0, S.lowR ** 2 - (h - S.yWide) ** 2));
  if (h <= S.ySide) return S.xWB - (h - S.yWB) * Math.tan(C180.lean);
  if (h <= S.yRoof) return S.cx + Math.sqrt(Math.max(0, C180.shoulderR ** 2 - (h - S.cy) ** 2));
  return Math.sqrt(Math.max(0, C180.roofR ** 2 - (h - S.yO) ** 2));
}

/** The 180's body, cab and cab bogie: its eaves where the shoulder meets the roof's arc. */
/** The height on the upper body (above the windows' bottom) where it's z across. */
export function heightAt(z: number): number {
  const [lo, hi] = bisect(yAt(SECTION.yWB), yAt(C180.top), (y) => hwAt(y) > z);
  return (lo + hi) / 2;
}
/** The black band along the roof and down the nose above the windscreen: as wide as the windscreen (its half-width), and where it starts on the body's sides. */
const roofBand = () => {
  const z = C180.front.screenW / 2;
  return { z, from: heightAt(z) };
};

/** The gangways' surrounds, at heights above the rails' top. */
export const gangway = () => ({ ...C180.gangway, bottom: yAt(C180.gangway.bottom), top: yAt(C180.gangway.top) });

const C180_SPEC: UnitSpec = {
  dim: { bodyBottom: yAt(C180.bottom), eaves: yAt(SECTION.yRoof), roofRise: C180.top - SECTION.yRoof, planRound: C180.planRound, nose: C180.profile.at(-1)![0], jointGap: 0.8 /* unverified */, width: 2 * HW },
  // (a driving car 23.71 m)
  cabExtra: 23.71 - C180.middle,
  endBogie: 3.83,
};

/** Heights up the section, from the body's bottom to its top, finer round the curves; and each of `exact` (by default where the roof's black band starts, so it starts there and not at the next height up). */
function sectionHeights(exact = [roofBand().from]): number[] {
  const ys: number[] = [];
  const add = (h0: number, h1: number, n: number) => {
    for (let i = 0; i < n; i++) ys.push(yAt(h0 + ((h1 - h0) * i) / n));
  };
  const S = SECTION;
  add(C180.bottom, S.yWB, 16);
  add(S.yWB, S.ySide, 2);
  add(S.ySide, S.yRoof, 8);
  add(S.yRoof, C180.top, 16);
  ys.push(yAt(C180.top));
  for (const y of exact) if (!ys.some((q) => Math.abs(q - y) < 1e-6)) ys.splice(ys.findIndex((q) => q > y), 0, y);
  return ys;
}

/** The section's outline from its right bottom over the roof to its left bottom: [z, y] (each of `exact` among its heights: see sectionHeights). */
export function sectionOutline(exact?: number[]): [number, number][] {
  const ys = sectionHeights(exact);
  return [...ys.map((y): [number, number] => [hwAt(y), y]), ...ys.slice(0, -1).reverse().map((y): [number, number] => [-hwAt(y), y])];
}

/** The outline swept from x0 to x1, from its point i0 to i1 (smooth normals). */
export function sweep(g: THREE.Group, x0: number, x1: number, pts: [number, number][], i0: number, i1: number, m: THREE.Material): void {
  const pos: number[] = [];
  const idx: number[] = [];
  const n = i1 - i0 + 1;
  for (const x of [x0, x1]) for (let j = i0; j <= i1; j++) pos.push(x, pts[j][1], pts[j][0]);
  for (let j = 0; j < n - 1; j++) idx.push(j, n + j, n + j + 1, j, n + j + 1, j + 1);
  g.add(meshFrom(pos, idx, m));
}

/** A car's doors: [middle, width, passenger door (pink) or the cab's end door (blue)], and its window spans. */
function c180Layout(c: CarEnds): { doors: { x: number; w: number; pink: boolean }[]; spans: [number, number][]; logos: boolean } {
  const [xa, xb] = unitBody(c);
  const tip = c.len / 2;
  const doors: { x: number; w: number; pink: boolean }[] = [];
  const end = (e: number, cab: boolean, bodyEnd: number) => {
    if (cab) doors.push({ x: e * (tip - C180.cab.door), w: C180.cab.doorW, pink: false });
    else doors.push({ x: bodyEnd - e * C180.joint.door, w: C180.door.w, pink: true });
    return cab ? e * (tip - C180.cab.windows) : bodyEnd - e * C180.joint.windows;
  };
  const a = end(-1, c.cabRear, xa);
  const b = end(1, c.cabFront, xb);
  doors.sort((p, q) => p.x - q.x);
  if (b - a >= C180.window) return { doors, spans: [[a, b]], logos: true };
  // (too short for a logo beside each door and a window between them: windows from door to door, a pillar clear of each)
  const [d0, d1] = [doors[0], doors[doors.length - 1]];
  return { doors, spans: [[d0.x + d0.w / 2 + C180.pillar, d1.x - d1.w / 2 - C180.pillar]], logos: false };
}

/** A Class 180 car: dark blue, a dark roof, pink doors with a DB logo and the lettering beside each. */
function make180Car(c: UnitCar, index: number): Car {
  const D = consist.dim;
  const g = new THREE.Group();
  const onSide = flatOn(g, HW);
  const blue = mat(C180.blue, { roughness: 0.4 });
  const roof = mat(C180.roof, { roughness: 0.7 });
  const pink = mat(C180.pink, { roughness: 0.4, ...bias(2) });
  const glass = mat(BAND_GLASS, { roughness: 0.15, metalness: 0.2, ...bias(4) });
  const seam = mat(0x0b1a2e, { roughness: 0.6, ...bias(3) });
  const dark = mat(C180.under, { roughness: 0.8 });
  const [xa, xb] = unitBody(c);
  const pr = D.planRound!;
  // (at a cab, on to where the nose's flanks begin)
  const sa = c.cabRear ? xa + pr - 0.005 : xa;
  const sb = c.cabFront ? xb - pr + 0.005 : xb;

  // The body: blue up to the dark roof
  const pts = sectionOutline();
  const iRoof0 = pts.findIndex(([, y]) => y >= roofBand().from);
  const iRoof1 = pts.length - 1 - iRoof0;
  sweep(g, sa, sb, pts, 0, iRoof0, blue);
  sweep(g, sa, sb, pts, iRoof0, iRoof1, roof);
  sweep(g, sa, sb, pts, iRoof1, pts.length - 1, blue);
  g.add(box(sb - sa, 0.02, 2 * hwAt(D.bodyBottom), dark, (sa + sb) / 2, D.bodyBottom + 0.01, 0));
  // (its ends at the gangways closed, in grey as the Railjet's)
  const endShape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const endGrey = mat(RJ.anthracite, { roughness: 0.6 });
  for (const [cab, x, e] of [[c.cabFront, sb, 1], [c.cabRear, sa, -1]] as const) {
    if (cab) continue;
    const geo = new THREE.ShapeGeometry(endShape).rotateY(e > 0 ? Math.PI / 2 : -Math.PI / 2);
    g.add(mesh(geo, endGrey, x, 0, 0));
    addGangwaySurround(g, x, e, gangway(), mat(C180.roof, { roughness: 0.6 }), glass);
  }

  /** A panel on a side from x0 to x1, y0 to y1, standing `out` from it, its corners rounded by r: bent to the section. */
  const panel = (x0: number, x1: number, y0: number, y1: number, m: THREE.Material, side: number, out: number, r = 0) => {
    const geo = r ? roundedRectGeo(x1 - x0, y1 - y0, r, 6) : new THREE.PlaneGeometry(x1 - x0, y1 - y0, 1, Math.max(1, Math.ceil((y1 - y0) / 0.03)));
    const yc = (y0 + y1) / 2;
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, hwAt(yc + p.getY(i)) - HW);
    onSide(geo, m, (x0 + x1) / 2, yc, side, out);
  };

  // The underframe between the bogies, the steps under the doors
  const L = c180Layout(c);
  const inF = bogieInset(c, true);
  const inR = bogieInset(c, false);
  const clear = (c180Single(c) ? 0 : C180.wheelbase / 2) + UNIT_WHEEL_R + 0.2;
  const [u0, u1] = [-c.len / 2 + inR + clear, c.len / 2 - inF - clear];
  const underTop = D.bodyBottom;
  g.add(box(u1 - u0, underTop - yAt(C180.underBottom), 2 * hwAt(underTop) - 0.4, dark, (u0 + u1) / 2, (underTop + yAt(C180.underBottom)) / 2, 0));
  const stepMat = mat(C180.step, { roughness: 0.7 });
  // (from inside the body's bottom edge out almost to its widest)
  const [zIn, zOut] = [hwAt(D.bodyBottom) - 0.05, HW - 0.03];
  for (const d of L.doors) for (const side of [-1, 1]) g.add(box(d.w, C180.stepH, zOut - zIn, stepMat, d.x, yAt(C180.door.y[0]) - C180.stepH / 2, (side * (zIn + zOut)) / 2));

  const [w0, w1] = C180.win.map(yAt);
  const [d0, d1] = C180.door.y.map(yAt);
  const B = C180.winBorder;
  const frame = mat(0x111214, { roughness: 0.5, ...bias(3) });
  const [p0, p1] = C180.door.pane.y.map(yAt);
  for (const side of [-1, 1]) {
    // The doors: pink, or (the cab's end door) outlined in the blue
    for (const d of L.doors) {
      const [x0, x1] = [d.x - d.w / 2, d.x + d.w / 2];
      if (d.pink) panel(x0, x1, d0, d1, pink, side, 0.008);
      else {
        const s = 0.02;
        panel(x0, x0 + s, d0, d1, seam, side, 0.008);
        panel(x1 - s, x1, d0, d1, seam, side, 0.008);
        panel(x0, x1, d1 - s, d1, seam, side, 0.008);
      }
      // (its window rounded as the side windows are, in a thin black border)
      const [q0, q1] = [d.x - C180.door.pane.w / 2, d.x + C180.door.pane.w / 2];
      panel(q0 - B, q1 + B, p0 - B, p1 + B, frame, side, 0.011, C180.winR + B);
      panel(q0, q1, p0, p1, glass, side, 0.014, C180.winR);
    }
    // The windows
    for (const [a, b] of L.spans)
      for (const w of fillWindows(a, b, C180.window, C180.pillar)) {
        panel(w.x - w.w / 2 - B, w.x + w.w / 2 + B, w0 - B, w1 + B, frame, side, 0.01, C180.winR + B);
        panel(w.x - w.w / 2, w.x + w.w / 2, w0, w1, glass, side, 0.012, C180.winR);
      }
    // The cab's small side window, behind the nose
    for (const [cab, e] of [[c.cabFront, 1], [c.cabRear, -1]] as const) {
      if (!cab) continue;
      const [ca, cb] = C180.cab.window.map((s) => e * (c.len / 2 - s)).sort((a, b) => a - b);
      const [y0, R] = [yAt(C180.cab.windowBottom), C180.cab.windowR];
      // (in a thin black border, as the side windows are)
      panel(ca - B, cb + B, y0 - B, w1 + B, frame, side, 0.01, R + B);
      panel(ca, cb, y0, w1, glass, side, 0.012, R);
    }
  }

  // The DB logo on the wall between each door and the windows, the lettering under it
  const walls: [number, number][] = [];
  for (const d of L.doors) {
    const towards = Math.sign(-d.x) || 1;
    const edge = d.x + (towards * d.w) / 2;
    const win = towards > 0 ? L.spans[0][0] : L.spans[0][1];
    walls.push(towards > 0 ? [edge, win] : [win, edge]);
  }
  const logoY = (w0 + w1) / 2;
  const n = (side: number) => new THREE.Vector3(0, Math.sin(C180.lean), side * Math.cos(C180.lean));
  const textMid = yAt((C180.door.y[0] + C180.win[0]) / 2 + 0.25);
  const white = mat(0xffffff, { roughness: 0.5 });
  const letters = { cap: 0.13, minCap: 0.07, tracking: 0.1, mid: textMid, z: hwAt(textMid) + 0.01, m: white };
  if (L.logos) {
    for (const [a, b] of walls) {
      if (b - a < 0.6) continue;
      for (const side of [-1, 1]) addDbLogo(g, new THREE.Vector3((a + b) / 2, logoY, side * (hwAt(logoY) + 0.008)), n(side), 0.36, b - a - 0.4, true); // (reversed: white, the blue showing through)
      addFittedLetters(g, a + 0.15, b - 0.15, letters);
    }
  } else {
    // (no logos: the lettering centred under the outermost windows, where it fits there twice as
    // it is, clear of the span's ends and of each other; else once, in the middle)
    const [a, b] = L.spans[0];
    const wins = fillWindows(a, b, C180.window, C180.pillar);
    branded(g, (bg) => {
      const geo = letterGeometry(letterFont(), stock.lettering, { capHeight: letters.cap, depth: 0.004, tracking: letters.tracking, maxWidth: Infinity });
      if (!geo) return;
      geo.computeBoundingBox();
      const w = geo.boundingBox!.max.x - geo.boundingBox!.min.x;
      geo.dispose();
      const margin = 0.15;
      const [x0, x1] = [wins[0]?.x ?? 0, wins.at(-1)?.x ?? 0];
      // (each copy's room: as far either side of its window's middle as the span's end, or the middle between them)
      const room = wins.length > 1 ? 2 * Math.min(x0 - a, (x1 - x0) / 2) - 2 * margin : 0;
      if (w <= room) for (const x of [x0, x1]) addFittedLetters(bg, x - room / 2, x + room / 2, letters);
      else addFittedLetters(bg, a + margin, b - margin, letters);
    });
  }

  if (c.cabFront) buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false, bogieIn: bogieInset(c, true), single: c180Single(c) });
  if (c.cabRear) buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index), bogieIn: bogieInset(c, false), single: c180Single(c) });
  return unitRunningGear(g, c, dark);
}

/** A bogie's centre in from the car's end at its usual place, at most leaving a little of the car between: a cab's under its nose, a joint's half what a middle car leaves beyond its bogies' centres. */
function c180BogieIn(c: CarEnds, front: boolean): number {
  return Math.min((front ? c.cabFront : c.cabRear) ? consist.endBogie : (C180.middle - C180.bogieCentres) / 2, c.len / 2 - 1.6);
}
/** Whether a car is too short for two bogies clear of each other (a wheelbase and the frames' overhang, with a gap): then it runs on a single axle at each end. */
function c180Single(c: CarEnds): boolean {
  return c.len - c180BogieIn(c, true) - c180BogieIn(c, false) < C180.wheelbase + 1.4;
}
/** A bogie's (or single axle's) centre in from the car's end. */
function c180Inset(c: CarEnds, front: boolean): number {
  if (c180Single(c)) return Math.max((front ? c.cabFront : c.cabRear) ? 1.8 : 1.2, c.len * 0.22);
  return c180BogieIn(c, front);
}

/** The nose's profile down its middle: upright at the foot, then sloping back and rounding over onto the roof (C180.profile). */
function c180Profile(f: NoseFrame): THREE.Curve<THREE.Vector2> {
  const { xF, bb, dir } = f;
  const pts = [new THREE.Vector2(xF, bb), ...C180.profile.map(([s, h]) => new THREE.Vector2(xF - dir * s, yAt(h)))];
  return new THREE.SplineCurve(pts);
}

/**
 * The front: yellow up to the windscreen's black border and beside the windscreen; the windscreen
 * in two panes either side of a silver pillar, its bottom a slight V; black above it up to the
 * roof, carried on along the roof as wide (see roofBand).
 */
function c180Front(c: NoseCtx): void {
  const { tAtY, glass } = c;
  // (each patch in two halves either side of the middle, so the ridge there stays sharp: one
  // across it would smooth its shading over)
  const patch: NoseCtx['patch'] = (t0, t1, u0, u1, out, m) => {
    if (u0 >= 0 || u1 <= 0) return c.patch(t0, t1, u0, u1, out, m);
    c.patch(t0, t1, u0, 0, out, m);
    c.patch(t0, t1, 0, u1, out, m);
  };
  const F = C180.front;
  const [s0, s1] = [screenSideBottom(), yAt(F.screen[1])];
  const U = roofBand().z / hwAt(s1);
  // (its sides upright, as far out as the roof's band all the way down: further in as a share of
  // the nose's half-width at its bottom (U0) than at its top (U), the nose being wider there)
  const Z = roofBand().z;
  const U0 = screenBottomU();
  /** Where the windscreen's side is at |u| (between U0 and U): below it, the yellow; above it, the glass. */
  const side = (u: number) => heightAt(Z / Math.abs(u));
  const yellow = mat(C180.yellow, { roughness: 0.45 });
  const black = mat(C180.roof, { roughness: 0.7 });
  const at = (y: number) => (u: number) => tAtY(u, y);
  /** The windscreen's bottom at u: lower towards the middle. */
  const bottom = (u: number) => yAt(F.screen[0]) + F.rise * Math.min(1, Math.abs(u) / U0);
  const under = (u: number) => tAtY(u, Math.abs(u) <= U0 ? bottom(u) - F.border : s0);
  // (yellow between the lamps from its bottom edge up; above the lamps round the corners; the
  // coupler's black box under it)
  const L = C180.lamps;
  patch(at(yAt(F.yellowBottom)), under, -L.inner, L.inner, 0.006, yellow);
  for (const e of [-1, 1]) patch((u) => tAtY(u, coverTop(u)), under, ...((e > 0 ? [L.inner, 1] : [-1, -L.inner]) as [number, number]), 0.006, yellow);
  patch(() => 0, at(yAt(F.yellowBottom)), -L.inner, L.inner, 0.006, black);
  patch((u) => tAtY(u, bottom(u) - F.border), (u) => tAtY(u, bottom(u)), -U0, U0, 0.006, black);
  // (beside it, up to its side)
  const besideTop = (u: number) => tAtY(u, Math.min(s1, side(u)));
  patch(at(s0), besideTop, -1, -U0, 0.006, yellow);
  patch(at(s0), besideTop, U0, 1, 0.006, yellow);
  // (and back from the nose's edge onto the flanks, out to a line carrying on the way the covers'
  // outer sides run where they reach that edge: wider as it rises)
  const [yb, yc] = [yAt(L.bottom), lampTop()];
  const coverAt = (sUp: number) => {
    const u = L.inner + (1 - L.inner) * coverReach(sUp);
    return c.surf(tAtY(u, yb + (yc - yb) * sUp), u);
  };
  const [p0, p1] = [coverAt(1 - 1e-3), coverAt(1)];
  // (its back edge on the plane through that line, straight up the flat of the side, and the point
  // on the roof's black band's edge above the cab door's front edge: bending back over the shoulder
  // to meet the band there)
  const band = roofBand();
  const h = 1e-3;
  const along = new THREE.Vector3(p1.x - p0.x, p1.y - p0.y, 0).normalize();
  const line = new THREE.Vector3(along.x / along.y, 1, (hwAt(yc + h) - hwAt(yc - h)) / (2 * h));
  const door = new THREE.Vector3(c.xF - c.dir * (C180.cab.door - C180.cab.doorW / 2), band.from, band.z);
  const corner = new THREE.Vector3(p1.x, yc, hwAt(yc));
  const n = line.clone().cross(door.clone().sub(corner));
  const back = (y: number) => {
    const xe = c.edgeX(y);
    const x = corner.x - (n.y * (y - corner.y) + n.z * (hwAt(y) - corner.z)) / n.x;
    return xe - c.dir * Math.max(0, c.dir * (xe - x));
  };
  // (both on up to the roof's black band: beside the windscreen to its edge on the nose, and on the
  // flanks to where it starts on the body's side)
  for (const e of [-1, 1]) patch(at(s1), (u) => tAtY(u, Math.max(s1, heightAt(band.z / Math.abs(u)))), ...((e > 0 ? [U, 1] : [-1, -U]) as [number, number]), 0.006, yellow);
  for (const e of [-1, 1]) {
    c.gridMesh(48, 6, (i, j) => {
      const y = yc + (band.from - yc) * i;
      const [xb, xe] = [back(y), c.edgeX(y)];
      return new THREE.Vector3(xb + (xe - xb) * j, y, e * (hwAt(y) + 0.006));
    }, yellow);
  }
  for (const e of [-1, 1]) patch((u) => tAtY(u, Math.abs(u) <= U0 ? bottom(u) : Math.min(s1, side(u))), at(s1), ...((e > 0 ? [F.pillarU, U] : [-U, -F.pillarU]) as [number, number]), 0.008, glass);
  // (the pillar down over the border below the glass too)
  patch((u) => tAtY(u, bottom(u) - F.border), at(s1), -F.pillarU, F.pillarU, 0.008, mat(C180.silver, { roughness: 0.3, metalness: 0.5 }));
  // (black above it, as wide as the roof's band: the surface itself is, see c180Surface)
}

/** The windscreen's side where it meets its bottom, as a share of the nose's half-width there (its sides upright: see roofBand). */
const screenBottomU = () => roofBand().z / hwAt(screenSideBottom());
/** The windscreen's bottom at its sides, up from the middle (see C180.front). */
const screenSideBottom = () => yAt(C180.front.screen[0] + C180.front.rise);
/** The lamps' covers' top at their outer end: under the windscreen's black border where it is at their inner edge, a little below it. */
const lampTop = () => {
  const F = C180.front;
  return yAt(F.screen[0] + F.rise * Math.min(1, C180.lamps.inner / screenBottomU()) - F.border - C180.lamps.below);
};

/** A lamp cover's top at |u| (inner to 1): from its outer end down inwards, as steeply as the windscreen's bottom (seen from ahead). */
const coverTop = (u: number) => {
  const y = lampTop();
  return y - (C180.front.rise / roofBand().z) * hwAt(y) * (1 - Math.abs(u));
};

/** How far across a lamp cover reaches at s of the way up it (a share of its top's): a quarter ellipse from its foot. */
const coverReach = (sUp: number) => {
  const L = C180.lamps;
  return L.foot + (1 - L.foot) * Math.sqrt(Math.max(0, 1 - (1 - sUp) ** 2));
};

/** The headlight above the windscreen: its middle's height. */
const topLampY = () => yAt(C180.front.screen[1] + (C180.top - C180.front.screen[1]) * C180.lamps.top.up);

/** A lamp set into the nose: its middle (height, z across), its well's radius, its glass's, its glass and, if its glass is smaller, the ring round it. */
interface C180Lamp { y: number; z: number; well: number; lens: number; m: THREE.Material; ring?: THREE.Material }
/** The nose's lamps (see C180.lamps). */
function c180LampSpots(c: NoseCtx): C180Lamp[] {
  const { o, surf, tAtY } = c;
  const L = C180.lamps;
  const [y0, y1] = [yAt(L.bottom), lampTop()];
  const spots: C180Lamp[] = [];
  const pale = mat(0x9a9ea2, { roughness: 0.3, metalness: 0.5, side: THREE.DoubleSide });
  for (const e of [-1, 1]) {
    /** Where on the cover a lamp `across` it and `up` it (shares) is. */
    const at = (across: number, up: number) => {
      const u = e * (L.inner + (1 - L.inner) * across);
      const y = y0 + (y1 - y0) * up;
      return { y, z: surf(tAtY(u, y), u).z };
    };
    spots.push({ ...at(L.head.across, L.head.up), well: L.head.ring, lens: L.head.r, m: lampMaterial('white', o.frontOfTrain), ring: pale });
    spots.push({ ...at(L.tail.across, L.tail.up), well: L.tail.r, lens: L.tail.r, m: lampMaterial('red', o.rearOfTrain) });
  }
  const T = L.top;
  spots.push({ y: topLampY(), z: 0, well: T.housing, lens: T.r, m: lampMaterial('white', o.frontOfTrain), ring: mat(0x3a3d40, { roughness: 0.4, metalness: 0.3, side: THREE.DoubleSide }) });
  return spots;
}
/** A lamp's well's outline, as (u, height) on the nose: a circle in (z, height). */
const wellOutline = (l: { y: number; z: number; well: number }): [number, number][] =>
  Array.from({ length: 32 }, (_, k) => {
    // (a little inside the well's walls, so the surface laps over their rim and no chink opens there)
    const r = l.well - 0.003;
    const a = (2 * Math.PI * k) / 32;
    const y = l.y + r * Math.sin(a);
    return [(l.z + r * Math.cos(a)) / hwAt(y), y];
  });

/**
 * A piece of the nose's surface, `out` off it: an outline and holes drawn as (u, height), filled
 * and finely divided, each point then carried onto the surface.
 */
export function nosePiece(c: NoseCtx, outline: [number, number][], holes: [number, number][][], out: number, m: THREE.Material): void {
  const { surf, normal, tAtY } = c;
  // (laid out across by asin(u), so its points crowd towards the sides, where the nose wraps round
  // onto the flanks and an even spread in u would leave its triangles' edges short of the surface)
  const v = ([u, y]: [number, number]) => new THREE.Vector2(Math.asin(THREE.MathUtils.clamp(u, -1, 1)) * HW, y);
  const fp = new THREE.Float32BufferAttribute(gridFill(outline.map(v), holes.map((h) => h.map(v)), 0.04), 3);
  // (each triangle cut at the middle, and each half's points given that side's normals, so the
  // ridge there stays sharp; the surface's own normals, as at its top, where it narrows to nothing,
  // its triangles' would be ragged)
  const pos: number[] = [];
  const nrm: number[] = [];
  // (each point worked out once: its triangles' corners share it)
  const done = new Map<string, number[]>();
  const put = (x: number, y: number, side: number) => {
    const k = `${x} ${y} ${side}`;
    const hit = done.get(k);
    if (hit) {
      pos.push(hit[0], hit[1], hit[2]);
      nrm.push(hit[3], hit[4], hit[5]);
      return;
    }
    const at = pos.length;
    putNew(x, y, side);
    done.set(k, [...pos.slice(at), ...nrm.slice(at)]);
  };
  const putNew = (x: number, y: number, side: number) => {
    const u = Math.sin(THREE.MathUtils.clamp(x / HW, -Math.PI / 2, Math.PI / 2));
    const t = tAtY(u, y);
    const n = normal(tAtY(side * Math.max(Math.abs(u), 2e-3), y), side * Math.max(Math.abs(u), 2e-3));
    // (outwards, forward or up or to its side: out at the flanks, where it faces nearly straight
    // across, its sign as forward-or-up alone is a toss-up)
    if (n.dot(new THREE.Vector3(c.dir * (1 - Math.abs(u)), 1 - Math.abs(u), u)) < 0) n.negate();
    const ok = Number.isFinite(n.x + n.y + n.z);
    const q = surf(t, u).addScaledVector(ok ? n : new THREE.Vector3(), out);
    pos.push(q.x, q.y, q.z);
    nrm.push(...(ok ? [n.x, n.y, n.z] : [0, 1, 0]));
  };
  for (const tri of sealed(fp)) {
    for (const side of [-1, 1]) {
      const poly: THREE.Vector2[] = [];
      tri.forEach((a, k) => {
        const b = tri[(k + 1) % 3];
        const [da, db] = [side * a.x, side * b.x];
        if (da >= 0) poly.push(a);
        if ((da > 0 && db < 0) || (da < 0 && db > 0)) poly.push(new THREE.Vector2(0, a.y + ((b.y - a.y) * da) / (da - db)));
      });
      if (poly.length < 3 || poly.every((q) => q.x === 0)) continue;
      for (let k = 1; k + 1 < poly.length; k++) for (const q of [poly[0], poly[k], poly[k + 1]]) put(q.x, q.y, side);
    }
  }
  const raw = new THREE.BufferGeometry();
  raw.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  raw.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  // (its points shared between triangles on the same side, so it shades smoothly)
  const geo = mergeVertices(raw);
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  const nn = geo.getAttribute('normal') as THREE.BufferAttribute;
  // (its triangles wound to face the way the normals do: a shape drawn the other way round faces in)
  const ix = geo.getIndex()!;
  const at = (k: number) => new THREE.Vector3(p.getX(k), p.getY(k), p.getZ(k));
  let facing = 0;
  for (let f = 0; f < ix.count; f += 3) {
    const [a, b, d] = [ix.getX(f), ix.getX(f + 1), ix.getX(f + 2)];
    const fn = at(b).sub(at(a)).cross(at(d).sub(at(a)));
    facing += fn.x * nn.getX(a) + fn.y * nn.getY(a) + fn.z * nn.getZ(a);
  }
  if (facing < 0) for (let f = 0; f < ix.count; f += 3) {
    const t = ix.getX(f + 1);
    ix.setX(f + 1, ix.getX(f + 2));
    ix.setX(f + 2, t);
  }
  c.g.add(mesh(geo, m));
}

/** The nose's surface, in place of the kit's one piece: with holes where the lamps are set in. */
function c180Surface(c: NoseCtx): { roofCut: (z: number) => number } {
  const y0 = c.bb;
  const spots = c180LampSpots(c);
  // (blue up to the black above the windscreen, which is as wide as the roof's band: from the
  // windscreen's top, or out at its sides where the band's edge reaches the nose)
  const F = C180.front;
  const s1 = yAt(F.screen[1]);
  const band = roofBand();
  const edge = (u: number) => (Math.abs(u) <= band.z / hwAt(s1) ? s1 : Math.max(s1, heightAt(band.z / Math.abs(u))));
  const N = 192;
  const line = Array.from({ length: N + 1 }, (_, i): [number, number] => [-1 + (2 * i) / N, edge(-1 + (2 * i) / N)]);
  const below = spots.filter((l) => l.y < s1);
  nosePiece(c, [[-1, y0], [1, y0], ...[...line].reverse()], below.map(wellOutline), 0.004, mat(C180.blue, { roughness: 0.4, side: THREE.DoubleSide }));
  // (black from there up,
  const black = mat(C180.roof, { roughness: 0.7, side: THREE.DoubleSide });
  const yCap = topLampY() + C180.lamps.top.housing + 0.05;
  // laid along the profile, which runs nearly level near the crown: laid out by height it would
  // smear and crack there; but round the top lamp a piece with its well left open, from the black's
  // foot to just above the lamp's housing, out a little past it either side)
  const uL = (C180.lamps.top.housing + 0.05) / hwAt(topLampY());
  // (its foot a little under the windscreen's glass, so no chink opens between them)
  const foot = (u: number) => edge(u) - (Math.abs(u) <= band.z / hwAt(s1) ? 0.01 : 0);
  const M = 32;
  const across = (i: number) => -uL - 0.01 + (2 * (uL + 0.01) * i) / M;
  const outline: [number, number][] = [
    ...Array.from({ length: M + 1 }, (_, i): [number, number] => [across(i), foot(across(i))]),
    [uL + 0.01, yCap + 0.02],
    [-uL - 0.01, yCap + 0.02],
  ];
  nosePiece(c, outline, spots.filter((l) => l.y >= s1).map(wellOutline), 0.004, black);
  c.patch((u) => c.tAtY(u, foot(u)), () => 1, -1, -uL, 0.004, black);
  c.patch((u) => c.tAtY(u, foot(u)), () => 1, uL, 1, 0.004, black);
  c.patch((u) => c.tAtY(u, yCap), () => 1, -uL, uL, 0.004, black);
  return { roofCut: () => 0 };
}

/**
 * The lamps: on each lower corner a black glass cover, straight along its top and inner side, its
 * outer side sweeping round to its bottom, wrapping round onto the corner; in it the headlight in a
 * pale ring and the tail light; one more headlight above the windscreen (see C180.lamps). Each set
 * in: facing straight ahead, set back as far as just touches the nose's curve (its face where the
 * surface round its outline is furthest back), black inside from there out to the surface.
 */
/** How far the lamps' covers stand off the nose's surface. */
const COVER_OUT = 0.008;

function c180Lamps(c: NoseCtx): void {
  const { g, dir, surf, tAtY } = c;
  const L = C180.lamps;
  const [y0, y1] = [yAt(L.bottom), lampTop()];
  const spots = c180LampSpots(c);
  const black = mat(0x0c0d0e, { roughness: 0.15, metalness: 0.4, side: THREE.DoubleSide });
  for (const e of [-1, 1]) {
    // The cover: up its inner edge, along its top, down its outer side round to its foot
    const N = 24;
    // (its top traced point by point: straight in u, as the yellow above it is, it's bent where it's laid out)
    const outline: [number, number][] = [[e * L.inner, y0], ...Array.from({ length: N }, (_, i): [number, number] => {
      const u = L.inner + ((1 - L.inner) * i) / N;
      return [e * u, coverTop(u)];
    })];
    for (let i = N; i >= 0; i--) {
      const sUp = i / N;
      outline.push([e * (L.inner + (1 - L.inner) * coverReach(sUp)), y0 + (y1 - y0) * sUp]);
    }
    nosePiece(c, outline, spots.filter((l) => Math.sign(l.z) === e).map(wellOutline), COVER_OUT, black);
  }
  /** How far forward the nose is (dir x) at height y, z across. */
  const front = (y: number, z: number) => {
    const u = THREE.MathUtils.clamp(z / hwAt(y), -1, 1);
    return dir * surf(tAtY(u, y), u).x;
  };
  const ahead = new THREE.Vector3(dir, 0, 0);
  const K = 32;
  for (const l of spots) {
    const ring = Array.from({ length: K + 1 }, (_, k) => {
      const a = (2 * Math.PI * k) / K;
      const [y, z] = [l.y + l.well * Math.sin(a), l.z + l.well * Math.cos(a)];
      return { y, z, front: front(y, z) };
    });
    const face = Math.min(...ring.map((q) => q.front));
    // (its walls: from its face forward to the nose's surface, all round)
    const pos: number[] = [];
    // (back past its back, and out to the faces of the pieces round it, which stand off the surface)
    for (let k = 1; k <= K; k++) for (const q of [ring[k - 1], ring[k]]) pos.push(dir * (face - 0.012), q.y, q.z, dir * (q.front + COVER_OUT), q.y, q.z);
    const idx: number[] = [];
    for (let k = 0; k < K; k++) idx.push(4 * k, 4 * k + 1, 4 * k + 2, 4 * k + 1, 4 * k + 3, 4 * k + 2);
    const walls = new THREE.BufferGeometry();
    walls.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    walls.setIndex(idx);
    walls.computeVertexNormals();
    const wm = mesh(walls, black);
    wm.castShadow = false;
    g.add(wm);
    // (its back: a ring round a smaller glass, or black)
    {
      const disc = mesh(new THREE.CircleGeometry(l.well, K), l.ring ?? black, dir * (face - 0.01), l.y, l.z);
      disc.rotation.y = (dir * Math.PI) / 2;
      disc.castShadow = false;
      g.add(disc);
    }
    // (the lamp's face there: lampOn stands its middle 3 cm out, 5 cm thick)
    lampOn(g, new THREE.Vector3(dir * (face - 0.055), l.y, l.z), ahead, l.lens, l.m);
  }
}

/**
 * The roof's black band carried on over the nose's flanks, where the body's roof meets the nose: on
 * the roof's arch as wide as the band, from the body's end forward to the nose's edge at each height.
 */
function c180RoofBand(c: NoseCtx): void {
  const { xR, dir, pr, edgeX, gridMesh } = c;
  const S = SECTION;
  const R = C180.roofR + 0.004;
  const band = roofBand();
  // (the band's edge on the roof's arch, as an angle from upright)
  const a0 = Math.asin(Math.min(1, band.z / C180.roofR));
  const xBack = xR - dir * pr;
  gridMesh(32, 8, (i, j) => {
    const a = -a0 + 2 * a0 * i;
    const [z, y] = [R * Math.sin(a), yAt(S.yO) + R * Math.cos(a)];
    // (forward a little past the nose's edge at that height, over the seam, a little short of its tip at the top)
    const xEdge = edgeX(Math.min(y, yAt(C180.top) - 0.005)) + dir * 0.04;
    return new THREE.Vector3(xBack + (xEdge - xBack) * j, y, z);
  }, mat(C180.roof, { roughness: 0.7 }));
}

const C180_NOSE: NoseType = {
  body: () => C180.blue,
  roughness: 0.4,
  halfWidth: (y) => hwAt(y),
  // (heights as the profile has them, the section's shape from the half-width)
  lift: (_f, yy) => yy,
  profile: c180Profile,
  roof: () => 1,
  openFlanks: true,
  // (rounded back in plan in proportion to its width at each height, so it keeps its shape up to the
  // roof's crown rather than narrowing there to a point)
  planDepth: (y) => (C180.planRound * hwAt(y)) / HW,
  // (a gentle ridge down its middle: part of its rounding a V; easing out from the windscreen's top
  // to the headlight above it, none from there up)
  plan: (u, y) => {
    const F = C180.front;
    const k = F.ridge * (1 - THREE.MathUtils.smoothstep(y, yAt(F.screen[1]), topLampY()));
    return (1 - k) * archRound(u) + k * Math.abs(u);
  },
  front: c180Front,
  setIn: c180Surface,
  extras: c180RoofBand,
  lamps: c180Lamps,
  skirt: (c) => {
    plainSkirt(c, c.bb - yAt(C180.skirtBottom), C180.blue);
    // (the coupler's black box carried on down it)
    skirtStrip(c, C180.lamps.inner, yAt(C180.skirtBottom), mat(C180.roof, { roughness: 0.7, side: THREE.DoubleSide }), false);
  },
};

export const CLASS_180: UnitType = {
  powerSupply: null,
  nose: C180_NOSE,
  spec: C180_SPEC,
  // (up to six cars one unit; beyond that, units of five best, then six, four, three)
  form: unitRun((n) => flirtUnits(n, { 5: 0, 6: 1, 4: 2, 3: 3 })),
  build: make180Car,
  ownBogies: true,
  endWheelbase: C180.wheelbase,
  // (a cab bogie C180_SPEC.endBogie from the tip; at a joint, as on a middle car: half of what its length leaves beyond the bogies' centres)
  inset: c180Inset,
  single: c180Single,
  // (a single axle without the old leaf spring)
  plainAxles: true,
  halfWidth: hwAt,
  gangway: gangway(),
  doors: (c) => c180Layout(c).doors.map((d) => d.x),
};
