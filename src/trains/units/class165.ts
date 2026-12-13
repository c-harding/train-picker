import * as THREE from 'three';
import { GWR_GREEN } from '../../brands';
import { letterFont, letterGeometry } from '../../wallLetters';
import { stock } from '../../stock';
import { bias, bisect, box, flatOn, mat, mesh, meshFrom } from '../../util';
import type { Car, CarEnds, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { BAND_GLASS, RJ } from '../liveries';
import { dualLampMaterial, fillWindows, lampMaterial, lampOn, roundedRectGeo } from '../kit/parts';
import { addGangwaySurround, COACH_ROOF, GANGWAY } from '../kit/carriage';
import { addDbLogo, addFittedLetters, branded } from '../kit/lettering';
import { bogieInset, rankedUnits, UNIT_WHEEL_R, unitBody, unitRun, unitRunningGear, type UnitSpec } from '../kit/units';
import { buildNose, type NoseCtx, type NoseFrame, type NoseType, noseDbLogo, skirtFlankX } from '../kit/nose';
import { ukSection } from '../kit/ukSection';
import { C180, yAt } from './class180';

/**
 * The Class 165 Networker Turbo in Great Western's green: diesel units of two or three cars, each
 * 23.5 m, on two bogies of its own; 2.81 m wide, 3.79 m high. Heights above the rails; lengths along
 * a car from its end (or the cab's tip). Measured off a side diagram and a photo where not marked
 * (unverified).
 */
const C165 = {
  green: GWR_GREEN, yellow: C180.yellow, roof: 0x2e3032, black: 0x141515, orange: 0xc8641c, white: 0xe8ece9, doorGreen: 0x3fbf55,
  doorGrey: 0x8a8e91, screen: 0x56636f, under: 0x3a3b3c, silver: 0xc4c8cc,
  /** The section (see ukSection): half its width, its top, the roof's radius, the sides' lean, the shoulder's fillet, the bottom's tuck, the body's bottom. */
  hw: 2.81 / 2, top: 3.79, roofR: 2.0, lean: (2.5 * Math.PI) / 180, shoulderR: 0.35, tuck: 0.15, bottom: 1.05,
  /** The dark roof's lower edge on the sides; the orange line just under it (bottom, top). */
  roofFrom: 3.34, line: [3.3, 3.33],
  /** How much higher the front's bronze (and the yellow under it) is than the sides' stripe, at its middle (from the side diagram). */
  frontRise: 0.07,
  /** The pale line along the sides (bottom, top): white on the body, green on the doors; broken for the logo near each end of a car (the gap's width, the logo's height and widest). */
  stripe: [1.535, 1.585], gap: 1.3, logoH: 0.26, logoW: 1.0,
  /** The side windows (bottom, top), their target width and the pillars between, their corners' radius, their thin black border; how far they keep from the doors, and from the body's end at a gangway. */
  win: [1.95, 2.86], window: 1.52, pillar: 0.24, winR: 0.12, winBorder: 0.025, fromDoor: 0.22, fromEnd: 0.5,
  /** The passenger doors (double, sliding plug): middle in from the car's end, width, bottom, top, the seam between the leaves; each leaf's window (width, bottom, top, corners' radius). */
  door: { in: 6.53, w: 1.45, y: [1.1, 3.18], seam: 0.02, pane: { w: 0.32, y: [1.86, 2.92], r: 0.1 } },
  /** The driver's door, from the tip: its middle, width, bottom, top; its window (width, bottom, top). */
  cab: { door: 1.45, w: 0.8, y: [1.17, 3.2], pane: { w: 0.42, y: [1.85, 2.95] } },
  /**
   * The front's side profile down its middle, smooth and convex: upright at `mid` (its foremost),
   * rounding back above it to the roof's top in a quarter superellipse (`back` behind the tip there,
   * its power n), and below it down the skirt in a quarter ellipse (as far back as `back` where it
   * would level out, `down` below mid); fitted to the diagram.
   */
  profile: { mid: 1.79, upper: { back: 1.25, n: 2.5 }, lower: { back: 0.9, down: 1.39 } },
  /**
   * The front in plan: at each height, from where its sides start curving in (the driver's door's
   * front) round to its front (`planRound`: how far behind the profile's furthest back point, at
   * the roof's top, the nose's flanks begin). Bowed
   * right across (`bow` back at the sides, a parabola, as on the Munich trams), and from `from` of
   * the way across, its sides curving ever more tightly back to meet the body's (a superellipse's
   * quarter, its power n, so with no line where they start).
   */
  planRound: 0.05,
  plan: { bow: 0.12, from: 0.5, n: 2.5 },
  /**
   * The front: the black surround (its bottom, its lower corners' radius) and the windscreen's two
   * panes in it (their bottom; out from the middle pillar's half-width, a share of the nose's):
   * their sides `sideBack` behind the tip, seen from beside (the diagram); their tops `topIn` below
   * the yellow's down the middle, seen from ahead, and `topR` round at their corners. The logo on
   * the black under them (its middle, height); the lettering under the black (its capitals' middle
   * and height).
   */
  front: { black: 1.8, blackR: 0.12, screen: 2.1, sideBack: { black: 0.21, screen: 0.17 }, topIn: { black: 0.17, screen: 0.26 }, topR: { black: 0.15, screen: 0.12 }, pillarU: 0.045, logo: [1.97, 0.15], letters: [1.66, 0.1] },
  /** The yellow's top edge: its middle's height, its top corners' radius (seen from ahead), the orange edging along it. */
  yellowTop: 3.38, yellowR: 0.15, edging: 0.03,
  /**
   * How far behind the front's tip the yellow reaches round its sides, seen from beside, at the
   * profile's foremost height (the diagram): an upright column across the front, so parallel to the
   * windscreen's sides; the profile's leaning back above and below curves it, seen from beside.
   * Short of the driver's door: the sides green between.
   */
  yellowBack: 0.29,
  /** The coupler's recess, a dark box open at the front and below (down to the skirt's bottom): its half-width (its sides upright), its top, its top corners' radius (seen from ahead), and how far behind the tip its back is. */
  recess: { z: 0.5, top: 1.22, r: 0.1, back: 0.5 },
  /** The lamps: their middles' height; the recess they sit in (rounded at its corners half as much as a headlight is round, its back upright and facing ahead); the headlight's and tail lamp's middles across, radii. */
  lamps: { y: 1.53, housing: { y: [1.41, 1.65], z: [0.58, 1.12] }, head: { z: 0.92, r: 0.07 }, tail: { z: 0.72, r: 0.07 } },
  /** The coupler's middle; the skirt's bottom under the front; how far behind the tip it's full depth along the flanks, and where it's risen to nothing. */
  couplerY: 0.92, skirtBottom: 0.55, skirtFull: 1.3, skirtEnd: 1.8,
  /** The underframe's boxes' bottom and how far in their sides slope by it; the steps under the doors' thickness. */
  underBottom: 0.45, underSlope: 0.3, stepH: C180.stepH,
  /** The bogies: wheelbase, their centres in from a car's end at a gangway and from the cab's tip. */
  wheelbase: 2.6, bogieIn: 3.4, endBogie: 4.0,
  /** Every car's length. */
  car: 23.5,
};

const SECTION_165 = ukSection({ hw: C165.hw, top: C165.top, roofR: C165.roofR, lean: C165.lean, shoulderR: C165.shoulderR, tuck: C165.tuck, bottom: C165.bottom, winBottom: C165.win[0] });
const S = SECTION_165.S;
const HW = C165.hw;
const hwAt = SECTION_165.hwAt;
/** How far the front's sides have curved back at u (a share of the way: see C165.plan). */
const corners165 = (u: number) => {
  const { from, n } = C165.plan;
  const t = Math.max(0, (Math.min(1, Math.abs(u)) - from) / (1 - from));
  return 1 - Math.max(0, 1 - t ** n) ** (1 / n);
};
/** How far behind the tip the front's sides start curving in: at the driver's door's front. */
const curveFrom = () => C165.cab.door - C165.cab.w / 2;
/** How deep the front is in plan at height y: from its profile back to where its sides start curving in. */
const planDepth165 = (y: number) => Math.max(0.01, curveFrom() - profileBack(y - yAt(0)));
/** How far the front is set back in plan at u across, at height y (see C165.plan). */
const setback165 = (u: number, y: number) => {
  const D = planDepth165(y);
  const bow = Math.min(C165.plan.bow, D / 2);
  return bow * u * u + (D - bow) * corners165(u);
};
/** That as a share of the front's depth there. */
const plan165 = (u: number, y: number) => setback165(u, y) / planDepth165(y);
/** The section's outline (see ukSection), its roof's arc divided evenly round (every 1.5°, not evenly up it, which leaves it faceted across the crown); and where the dark roof starts. */
const outline165 = () => {
  const a0 = Math.acos((S.yRoof - S.yO) / C165.roofR);
  const n = Math.ceil(a0 / THREE.MathUtils.degToRad(1.5));
  const arc = Array.from({ length: n - 1 }, (_, i) => yAt(S.yO + C165.roofR * Math.cos((a0 * (i + 1)) / n)));
  return SECTION_165.outline([yAt(C165.roofFrom), ...arc]);
};

/** The gangways' surrounds: as the coaches' from the floor up to as far below the roof's top as theirs are. */
const gangway = () => ({ ...GANGWAY, bottom: yAt(1.15), top: yAt(C165.top - (COACH_ROOF.eaves + COACH_ROOF.rise - GANGWAY.top)) });

const C165_SPEC: UnitSpec = {
  dim: { bodyBottom: yAt(C165.bottom), eaves: yAt(S.yRoof), roofRise: C165.top - S.yRoof, planRound: C165.planRound, nose: C165.profile.upper.back, jointGap: 0.8 /* unverified */, width: 2 * HW },
  cabExtra: 0,
  endBogie: C165.endBogie,
};

interface Door { x: number; w: number; driver: boolean }
/**
 * A car's side: its doors (two passenger doors, and the driver's at a cab), its windows' spans
 * (from each end to the nearer door, and between the doors) and where the pale line runs, its
 * gaps (for the logos) at the end spans' middles.
 */
function c165Layout(c: CarEnds): { doors: Door[]; ends: [number, number][]; middle: [number, number]; line: [number, number]; logos: number[] } {
  const [xa, xb] = unitBody(c);
  const tip = c.len / 2;
  const D = C165.door;
  const doors: Door[] = [];
  const ends: [number, number][] = [];
  const keep = D.w / 2 + C165.fromDoor;
  /** An end's doors and window span, and where the line ends (e: +1 the front). */
  const end = (e: number, cab: boolean, bodyEnd: number) => {
    const xp = e * (tip - D.in);
    doors.push({ x: xp, w: D.w, driver: false });
    let outer: number;
    let lineEnd: number;
    if (cab) {
      const xd = e * (tip - C165.cab.door);
      doors.push({ x: xd, w: C165.cab.w, driver: true });
      outer = xd - e * (C165.cab.w / 2 + C165.fromDoor);
      lineEnd = xd + (e * C165.cab.w) / 2;
    } else {
      outer = bodyEnd - e * C165.fromEnd;
      lineEnd = bodyEnd;
    }
    // (the end's windows on the door's outer side, the middle's on its inner)
    const near = xp + e * keep;
    ends.push(e < 0 ? [outer, near] : [near, outer]);
    return { inner: xp - e * keep, lineEnd };
  };
  const a = end(-1, c.cabRear, xa);
  const b = end(1, c.cabFront, xb);
  // (too short for two windows either side of each door, as at full length: one door in the
  // middle instead, the windows either side of it)
  const pairs = (s: [number, number]) => fillWindows(s[0], s[1], C165.window, C165.pillar).length >= 2;
  if (![...ends, [a.inner, b.inner] as [number, number]].every(pairs)) {
    const kept = doors.filter((d) => d.driver);
    kept.push({ x: 0, w: D.w, driver: false });
    // (the window spans' outer ends: the rear end's first, the front's last)
    const outer = [ends[0][0], ends[1][1]];
    const one: [number, number][] = [[outer[0], -keep], [keep, outer[1]]];
    kept.sort((p, q) => p.x - q.x);
    return { doors: kept, ends: one, middle: [0, 0], line: [a.lineEnd, b.lineEnd], logos: one.map(([p, q]) => (p + q) / 2) };
  }
  doors.sort((p, q) => p.x - q.x);
  return { doors, ends, middle: [a.inner, b.inner], line: [a.lineEnd, b.lineEnd], logos: ends.map(([p, q]) => (p + q) / 2) };
}

/** A Class 165 car: green, its roof dark, grey double doors, a pale line along it, the orange line along its top. */
function make165Car(c: UnitCar, index: number): Car {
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

  // The body: green up to the dark roof
  const yR = yAt(C165.roofFrom);
  const pts = outline165();
  const i0 = pts.findIndex(([, y]) => Math.abs(y - yR) < 1e-9);
  const i1 = pts.length - 1 - i0;
  const sweep = (j0: number, j1: number, m: THREE.Material) => {
    const pos: number[] = [];
    const idx: number[] = [];
    const n = j1 - j0 + 1;
    for (const x of [sa, sb]) for (let j = j0; j <= j1; j++) pos.push(x, pts[j][1], pts[j][0]);
    for (let j = 0; j < n - 1; j++) idx.push(j, n + j, n + j + 1, j, n + j + 1, j + 1);
    // (casting its shadow: single-sided, it can't shade itself in stripes, and else only the closed
    // ends at the gangways, standing to the roof's top, would cast the body's)
    g.add(meshFrom(pos, idx, m, true));
  };
  sweep(0, i0, green);
  sweep(i0, i1, roof);
  sweep(i1, pts.length - 1, green);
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
  const single = c165Single(c);
  const clear = (single ? 0 : C165.wheelbase / 2) + UNIT_WHEEL_R + 0.2;
  const [u0, u1] = [-c.len / 2 + bogieInset(c, false) + clear, c.len / 2 - bogieInset(c, true) - clear];
  const underTop = D.bodyBottom;
  const yB = yAt(C165.underBottom);
  const zTop = hwAt(underTop) - 0.2;
  const section = new THREE.Shape([new THREE.Vector2(-zTop, underTop), new THREE.Vector2(zTop, underTop), new THREE.Vector2(zTop - C165.underSlope, yB), new THREE.Vector2(-zTop + C165.underSlope, yB)]);
  // (each two fifths of the room between the bogies, a fifth between them)
  const len = 0.4 * (u1 - u0);
  if (len > 0.5) {
    for (const x0 of [u0, u1 - len]) {
      const geo = new THREE.ExtrudeGeometry(section, { depth: len, bevelEnabled: false }).rotateY(Math.PI / 2);
      g.add(mesh(geo, dark, x0, 0, 0));
    }
  }
  const L = c165Layout(c);
  const stepMat = mat(C180.step, { roughness: 0.7 });
  // (from inside the body's bottom edge out almost to its widest)
  const [zIn, zOut] = [hwAt(D.bodyBottom) - 0.05, HW - 0.03];
  for (const d of L.doors) for (const side of [-1, 1]) g.add(box(d.w, C165.stepH, zOut - zIn, stepMat, d.x, yAt(d.driver ? C165.cab.y[0] : C165.door.y[0]) - C165.stepH / 2, (side * (zIn + zOut)) / 2));

  const [w0, w1] = C165.win.map(yAt);
  const B = C165.winBorder;
  const frame = mat(0x111214, { roughness: 0.5, ...bias(3) });
  const doorMat = mat(C165.doorGrey, { roughness: 0.45, metalness: 0.2, ...bias(2) });
  const seam = mat(0x06120d, { roughness: 0.6, ...bias(3) });
  const orange = mat(C165.orange, { roughness: 0.45, ...bias(2) });
  const white = mat(C165.white, { roughness: 0.45, ...bias(2) });
  const doorGreen = mat(C165.doorGreen, { roughness: 0.45, ...bias(4) });
  const [l0, l1] = C165.stripe.map(yAt);
  const spans = [...L.ends, L.middle].map(([a, b]) => fillWindows(a, b, C165.window, C165.pillar));
  // (the pale line's pieces: from end to end, less the doors and the logos' gaps)
  const cuts: [number, number][] = [...L.doors.map((d): [number, number] => [d.x - d.w / 2, d.x + d.w / 2]), ...L.logos.map((x): [number, number] => [x - C165.gap / 2, x + C165.gap / 2])].sort((p, q) => p[0] - q[0]);
  const pieces: [number, number][] = [];
  let from = L.line[0];
  for (const [p, q] of cuts) {
    if (p > from) pieces.push([from, Math.min(p, L.line[1])]);
    from = Math.max(from, q);
  }
  if (L.line[1] > from) pieces.push([from, L.line[1]]);
  for (const side of [-1, 1]) {
    // The orange line along the top, the pale line along the side
    panel(sa, sb, yAt(C165.line[0]), yAt(C165.line[1]), orange, side, 0.004);
    for (const [p, q] of pieces) panel(p, q, l0, l1, white, side, 0.004);
    for (const d of L.doors) {
      const [x0, x1] = [d.x - d.w / 2, d.x + d.w / 2];
      if (!d.driver) {
        // A passenger door: grey, flush, the seam between its leaves; each leaf's tall window; the line across it in green
        const [d0, d1] = C165.door.y.map(yAt);
        panel(x0, x1, d0, d1, doorMat, side, 0.006);
        const s = C165.door.seam;
        panel(d.x - s / 2, d.x + s / 2, d0, d1, seam, side, 0.008);
        const P = C165.door.pane;
        const [p0, p1] = P.y.map(yAt);
        for (const e of [-1, 1]) {
          const xm = d.x + (e * d.w) / 4;
          panel(xm - P.w / 2 - B, xm + P.w / 2 + B, p0 - B, p1 + B, frame, side, 0.009, P.r + B);
          panel(xm - P.w / 2, xm + P.w / 2, p0, p1, glass, side, 0.011, P.r);
        }
        panel(x0, x1, l0, l1, doorGreen, side, 0.01);
        continue;
      }
      // The driver's door: green, outlined by its seams, its window up top, a handrail each side, the line across it in green
      const [d0, d1] = C165.cab.y.map(yAt);
      const s = 0.02;
      panel(x0, x0 + s, d0, d1, seam, side, 0.006);
      panel(x1 - s, x1, d0, d1, seam, side, 0.006);
      panel(x0, x1, d1 - s, d1, seam, side, 0.006);
      panel(x0, x1, d0, d0 + s, seam, side, 0.006);
      const P = C165.cab.pane;
      panel(d.x - P.w / 2 - B, d.x + P.w / 2 + B, yAt(P.y[0]) - B, yAt(P.y[1]) + B, frame, side, 0.009, 0.06 + B);
      panel(d.x - P.w / 2, d.x + P.w / 2, yAt(P.y[0]), yAt(P.y[1]), glass, side, 0.012, 0.06);
      panel(x0 + s, x1 - s, l0, l1, doorGreen, side, 0.008);
    }
    // The windows
    for (const w of spans.flat()) {
      panel(w.x - w.w / 2 - B, w.x + w.w / 2 + B, w0 - B, w1 + B, frame, side, 0.01, C165.winR + B);
      panel(w.x - w.w / 2, w.x + w.w / 2, w0, w1, glass, side, 0.012, C165.winR);
    }
  }

  // The logo in each gap in the pale line: white, the green showing through
  const n = (side: number, y: number) => {
    const h = 1e-3;
    return new THREE.Vector3(0, -(hwAt(y + h) - hwAt(y - h)) / (2 * h), side).normalize();
  };
  const logoY = (l0 + l1) / 2;
  for (const x of L.logos) for (const side of [-1, 1]) addDbLogo(g, new THREE.Vector3(x, logoY, side * (hwAt(logoY) + 0.008)), n(side, logoY), C165.logoH, C165.logoW, true);
  // The lettering under the middle run of windows: centred under its outermost, where it fits there
  // twice as it is, clear of the run's ends and of each other; else once, in the middle
  const textMid = yAt(C165.win[0] - 0.2);
  const letters = { cap: 0.13, minCap: 0.07, tracking: 0.1, mid: textMid, z: hwAt(textMid) + 0.01, m: mat(0xffffff, { roughness: 0.5 }) };
  const mid = spans[2];
  if (mid.length) {
    const [a, b] = L.middle;
    branded(g, (bg) => {
      const geo = letterGeometry(letterFont(), stock.lettering, { capHeight: letters.cap, depth: 0.004, tracking: letters.tracking, maxWidth: Infinity });
      if (!geo) return;
      geo.computeBoundingBox();
      const w = geo.boundingBox!.max.x - geo.boundingBox!.min.x;
      geo.dispose();
      const margin = 0.15;
      const [x0, x1] = [mid[0].x, mid.at(-1)!.x];
      const room = mid.length > 1 ? 2 * Math.min(x0 - a, (x1 - x0) / 2) - 2 * margin : 0;
      if (w <= room) for (const x of [x0, x1]) addFittedLetters(bg, x - room / 2, x + room / 2, letters);
      else addFittedLetters(bg, a + margin, b - margin, letters);
    });
  }

  if (c.cabFront) buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false, bogieIn: bogieInset(c, true), single });
  if (c.cabRear) buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index), bogieIn: bogieInset(c, false), single });
  return unitRunningGear(g, c, dark);
}

/** A bogie's centre in from the car's end at its usual place, at most leaving a little of the car between. */
function c165BogieIn(c: CarEnds, front: boolean): number {
  return Math.min((front ? c.cabFront : c.cabRear) ? consist.endBogie : C165.bogieIn, c.len / 2 - 1.6);
}
/** Whether a car is too short for two bogies clear of each other: then it runs on a single axle at each end. */
function c165Single(c: CarEnds): boolean {
  return c.len - c165BogieIn(c, true) - c165BogieIn(c, false) < C165.wheelbase + 1.4;
}
/** A bogie's (or single axle's) centre in from the car's end. */
function c165Inset(c: CarEnds, front: boolean): number {
  if (c165Single(c)) return Math.max((front ? c.cabFront : c.cabRear) ? 1.8 : 1.2, c.len * 0.22);
  return c165BogieIn(c, front);
}

/** How far behind the tip the front is at height h (above the rails) below its foremost (see C165.profile). */
function profileBack(h: number): number {
  const { mid, upper } = C165.profile;
  if (h <= mid) return lowerBack(h);
  const sinA = Math.min(1, (h - mid) / (C165.top - mid)) ** (upper.n / 2);
  return upper.back * (1 - Math.sqrt(Math.max(0, 1 - sinA * sinA)) ** (2 / upper.n));
}
function lowerBack(h: number): number {
  const { mid, lower } = C165.profile;
  if (h >= mid) return 0;
  const v = Math.min(1, (mid - h) / lower.down);
  return lower.back * (1 - Math.sqrt(1 - v * v));
}

/** The front's profile down its middle (see C165.profile): from the body's bottom up to its foremost, then round over to the roof's top. */
class C165Profile extends THREE.Curve<THREE.Vector2> {
  /** The share of t below the foremost point (about its share of the length). */
  private k = 0.25;
  constructor(
    private xF: number,
    private dir: number,
  ) {
    super();
  }
  getPoint(t: number, target = new THREE.Vector2()): THREE.Vector2 {
    const { mid, upper } = C165.profile;
    let s: number;
    let h: number;
    if (t < this.k) {
      h = C165.bottom + ((mid - C165.bottom) * t) / this.k;
      s = lowerBack(h);
    } else {
      const a = ((Math.PI / 2) * (t - this.k)) / (1 - this.k);
      const e = 2 / upper.n;
      s = upper.back * (1 - Math.cos(a) ** e);
      h = mid + (C165.top - mid) * Math.sin(a) ** e;
    }
    return target.set(this.xF - this.dir * s, yAt(h));
  }
}

function c165Profile(f: NoseFrame): THREE.Curve<THREE.Vector2> {
  return new C165Profile(f.xF, f.dir);
}

/**
 * The yellow face's outline, measured on the front itself (across it, round its bow and corners, as
 * far as the sides): level along its top, its top corners quarter circles R across, their centres R
 * below its top and R in from where the front meets the sides. Measured so (rather than seen from
 * ahead, where the corners' turning back squeezes them) the corners stay round as they reach the sides.
 */
/** Where across (u) the column lies that is `back` behind the front's tip at height y. */
function uAtBack(y: number, back: number): number {
  return bisect(0, 1, (u) => setback165(u, y) < back, 30)[0];
}

const yellowFace = (() => {
  const R = C165.yellowR;
  const yc = yAt(C165.yellowTop - R);
  // (the columns' spacing measured round the front at the corners' height, at points packed ever
  // closer towards the sides, where they turn ever faster)
  const N = 2000;
  const uAt = Float64Array.from({ length: N + 1 }, (_, i) => 1 - (1 - i / N) ** 8);
  const arc = new Float64Array(N + 1);
  for (let i = 1; i <= N; i++) arc[i] = arc[i - 1] + Math.hypot((uAt[i] - uAt[i - 1]) * hwAt(yc), setback165(uAt[i], yc) - setback165(uAt[i - 1], yc));
  const total = arc[N];
  /** Where in a table of rising values v lies: the index below it, and the share of the way on to the next. */
  const find = (tab: Float64Array, v: number): [number, number] => {
    let [lo, hi] = [0, N];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (tab[mid] <= v) lo = mid;
      else hi = mid;
    }
    return [lo, Math.min(1, Math.max(0, (v - tab[lo]) / (tab[hi] - tab[lo] || 1)))];
  };
  const around = (u: number) => {
    const [i, f] = find(uAt, Math.min(1, Math.abs(u)));
    return (arc[i] + (arc[i + 1] - arc[i]) * f) / total;
  };
  const back = (share: number) => {
    const [i, f] = find(arc, Math.min(1, share) * total);
    return uAt[i] + (uAt[i + 1] - uAt[i]) * f;
  };
  // (the outline itself seen from ahead, across at the corners' height: its sides where the front's
  // sides have curved back as far as the yellow reaches)
  const hw = hwAt(yc);
  const yMid = yAt(C165.profile.mid);
  const uY = uAtBack(yMid, C165.yellowBack);
  const width = uY * hw;
  const zc = width - R;
  /** Where (u) the corners start. */
  const uc = zc / hw;
  /** Where (u) the share s of the way from u0 to u1 lies, measured round the front (both signed). */
  const spacing = (u0: number, u1: number, s: number) => {
    const signed = (u: number) => Math.sign(u) * around(u);
    const v = signed(u0) + (signed(u1) - signed(u0)) * s;
    return Math.sign(v) * back(Math.abs(v));
  };
  /** How many columns a piece from u0 to u1 needs: as many as 96 across the whole front would give it, and at least 4. */
  const cols = (u0: number, u1: number) => Math.max(4, Math.ceil(96 * Math.abs(Math.sign(u1) * around(u1) - Math.sign(u0) * around(u0))));
  /** How far round the front from its middle u is, in metres (at the corners' height). */
  const arcTo = (u: number) => around(u) * total;
  return { yc, uc, uY, spacing, cols, hw, arcTo };
})();

/**
 * The front: yellow up to the orange line across its top, the roof's dark grey above; a black
 * surround with the windscreen's two panes in it; the lamps' housings either side below.
 */
function c165Front(c: NoseCtx): void {
  const { tAtY, patch } = c;
  const F = C165.front;
  const at = (h: number) => (u: number) => tAtY(u, yAt(h));
  const black = mat(C165.black, { roughness: 0.6 });
  // (the black surround and the windscreen in it: rounded rectangles inside the yellow's, split
  // where their corners start)
  // (their tops on planes parallel to the bronze's along the front's top: see frontPlane)
  const plane = frontPlane(c);
  const yTop = yAt(C165.line[1]) + C165.frontRise - C165.edging;
  // (each `inset` below the yellow's top down the front's middle, seen from ahead: the planes
  // themselves lean back, so the same step along them would show less than it does at the sides)
  const yMid = plane(0, yTop);
  /** A top on the plane through the middle `inset` below the yellow's top, its outer corners rounded (radius r, seen from ahead) down into its sides at u = ±side. */
  const rounded = (inset: number, side: number, r: number) => {
    const level = plane.levelAt(yMid - inset);
    return (u: number) => {
      const d = Math.max(0, (Math.abs(u) - side) * yellowFace.hw + r);
      return plane(u, level) - (r - Math.sqrt(Math.max(0, r * r - d * d)));
    };
  };
  // (their sides upright columns, as far back as the diagram has them at the windscreen's height)
  const yS = yAt(2.35);
  const uB = uAtBack(yS, F.sideBack.black);
  const uS = uAtBack(yS, F.sideBack.screen);
  const bTop = rounded(F.topIn.black, uB, F.topR.black);
  // (its bottom level, its outer corners rounded: seen from ahead, as the yellow's)
  const zB = uB * yellowFace.hw;
  const bBottom = (u: number) => {
    const d = Math.max(0, Math.abs(u) * yellowFace.hw - (zB - F.blackR));
    return yAt(F.black) + F.blackR - Math.sqrt(Math.max(0, F.blackR ** 2 - d * d));
  };
  const uBr = (zB - F.blackR) / yellowFace.hw;
  for (const [a, b] of [[-uB, -uBr], [-uBr, uBr], [uBr, uB]]) patch((u) => tAtY(u, bBottom(u)), (u) => tAtY(u, bTop(u)), a, b, 0.008, black, yellowFace.spacing, yellowFace.cols(a, b));
  const screen = mat(C165.screen, { roughness: 0.08, metalness: 0.5 });
  const sTop = rounded(F.topIn.screen, uS, F.topR.screen);
  const g0 = F.pillarU;
  for (const [a, b] of [[-uS, -g0], [g0, uS]]) patch(at(F.screen), (u) => tAtY(u, sTop(u)), a, b, 0.011, screen, yellowFace.spacing, yellowFace.cols(a, b));
  // (the lamps' housings, dark, set in the yellow)
  // The orange line carried back along the flanks to the body: as far off the surface as the body's
  // where it meets it, easing onto it where the nose's begins (drawn nearer there, to win over the green)
  const flankOrange = mat(C165.orange, { roughness: 0.45, ...bias(1) });
  const [l0, l1] = C165.line.map(yAt);
  for (const e of [-1, 1])
    c.gridMesh(2, 24, (i, j) => {
      const y = l0 + (l1 - l0) * i;
      const xb = c.xR - c.dir * c.pr;
      return new THREE.Vector3(xb + (c.edgeX(y) - xb) * j, y, e * (hwAt(y) + 0.004 * (1 - j)));
    }, flankOrange);
  // The roof's dark grey over the flanks, from the body to the nose's edge at each height, likewise
  const yR = yAt(C165.roofFrom);
  const arc = outline165().filter(([, y]) => y >= yR - 1e-9);
  c.gridMesh(arc.length - 1, 8, (i, j) => {
    const [z, y] = arc[Math.round(i * (arc.length - 1))];
    const xb = c.xR - c.dir * c.pr;
    const xe = c.edgeX(Math.min(y, yAt(C165.top) - 0.005)) + c.dir * 0.01;
    const k = 1 + (0.004 * (1 - j)) / Math.hypot(z, y - yAt(S.yO));
    return new THREE.Vector3(xb + (xe - xb) * j, yAt(S.yO) + (y - yAt(S.yO)) * k, z * k);
  }, mat(C165.roof, { roughness: 0.7, side: THREE.DoubleSide, ...bias(1) }));
}

/** The logo on the black under the windscreen, white; the lettering under the black, in black on the yellow, bent round the front. */
function c165Logo(c: NoseCtx): void {
  const [y, h] = C165.front.logo;
  noseDbLogo(c, yAt(y), 0.012, h, 1.4, true, true);
  const [ly, cap] = C165.front.letters;
  const { surf, tAtY, dir } = c;
  const m = mat(0x101010, { roughness: 0.5 });
  branded(c.g, (bg) => {
    const geo = letterGeometry(letterFont(), stock.lettering, { capHeight: cap, depth: 0.004, tracking: 0.08, maxWidth: 1.6 });
    if (!geo) return;
    geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    geo.translate(-(bb.min.x + bb.max.x) / 2, yAt(ly) - cap / 2, 0);
    // (each point across onto the front at its height, a little proud of it; turned to read from ahead)
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const [x, yy, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      const zz = -dir * x;
      const u = zz / hwAt(yy);
      const q = surf(tAtY(u, yy), u);
      p.setXYZ(i, q.x + dir * (0.007 + z), yy, zz);
    }
    geo.computeVertexNormals();
    const mm = mesh(geo, m);
    mm.castShadow = false;
    bg.add(mm);
  });
}

/** Two lamps in each housing: the headlight outboard, the tail lamp (white ahead, red behind) inboard. */
function c165Lamps(c: NoseCtx): void {
  const { g, o, dir } = c;
  const L = C165.lamps;
  const y = yAt(L.y);
  const ahead = new THREE.Vector3(dir, 0, 0);
  // (on the recesses' backs, facing ahead: see c165LampRecesses)
  for (const e of [-1, 1]) {
    const { xBack } = lampRim(c, e);
    for (const [z, r, m] of [[L.head.z, L.head.r, lampMaterial('white', o.frontOfTrain)], [L.tail.z, L.tail.r, dualLampMaterial(o.frontOfTrain, o.rearOfTrain)]] as const)
      lampOn(g, new THREE.Vector3(xBack(e * z) - dir * 0.02, y, e * z), ahead, r, m);
  }
}

/**
 * The skirt, hanging from the nose's bottom edge: at each height below it the front's plan carried
 * on down, set back as the profile curves back (see lowerBack) and narrowed as the sides curve in
 * below their widest; along the flanks the sides' curve carried on down, shallower towards the back,
 * from its full depth to nothing just ahead of the bogie. Yellow round the front (to where it meets
 * the flanks), green along them; the coupler's recess open across the front (see c165Recess).
 */
function c165Skirt(c: NoseCtx): void {
  const { g, bb, dir, xF } = c;
  const H = bb - yAt(C165.skirtBottom);
  const flankX = xF - dir * Math.min(C165.skirtEnd, dir * (xF - skirtFlankX(c)));
  const planDepth = planDepth165;
  const b0 = lowerBack(C165.bottom);
  const front = skirtFront(c);
  const sEnd = dir * (xF - flankX);
  const depth = (x: number) => H * (1 - THREE.MathUtils.smoothstep(dir * (xF - x), C165.skirtFull, sEnd));
  /** A flank's point (e: which side) k of the way from the front's corner back to its end, f of the way down. */
  const flank = (e: number, k: number, f: number) => {
    // (its depth, and so its height, from where it is at the skirt's top)
    const x0 = xF - dir * (b0 + planDepth(bb));
    const xTop = x0 + (flankX - x0) * k;
    const y = bb + 0.02 - (depth(xTop) + 0.02) * f;
    const xc = front(e, y).x;
    return new THREE.Vector3(xc + (flankX - xc) * k, y, e * (hwAt(y) - 0.002));
  };
  const yOf = (f: number) => bb + 0.02 - (H + 0.02) * f;
  const ROWS = 12;
  /** A grid over the skirt, rows down it, each row's points p(f, j) for j up to cols. */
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
  const side = THREE.DoubleSide;
  const yellow = mat(C165.yellow, { roughness: 0.45, side });
  const green = mat(C165.green, { roughness: 0.4, side });
  const FLANK = Math.max(2, Math.ceil(sEnd / 0.1));
  for (const e of [-1, 1]) grid(FLANK, (f, j) => flank(e, j / FLANK, f), green);
  // (either side of the coupler's recess, which is open from the nose's bottom edge down: across
  // from the side to the recess's upright side at each height, spaced evenly round the front)
  const COLS = 16;
  // (green beside the yellow, round the front's sides, as above: see yellowFace)
  const uY = yellowFace.uY;
  for (const e of [-1, 1]) {
    grid(4, (f, j) => front(yellowFace.spacing(e, e * uY, j / 4), yOf(f)), green);
    grid(COLS, (f, j) => {
      const y = yOf(f);
      return front(yellowFace.spacing(e * uY, (e * recessZ(y)) / hwAt(y), j / COLS), y);
    }, yellow);
  }
  c165Recess(c);
}

/** The coupler's recess's half-width as a share of the nose's (its sides upright on the nose, at its top as wide as C165.recess has it). */
/** Whether the point z across at height y (seen from ahead) is in the coupler's recess. */
function inRecess(z: number, y: number): boolean {
  const R = C165.recess;
  const [zR, y1] = [R.z, yAt(R.top)];
  const a = Math.abs(z);
  if (a > zR) return false;
  const d = Math.max(0, a - (zR - R.r));
  return y <= y1 - (R.r - Math.sqrt(Math.max(0, R.r * R.r - d * d)));
}
/** How far across the coupler's recess reaches at height y (0 above it). */
function recessZ(y: number): number {
  const R = C165.recess;
  const yc = yAt(R.top) - R.r;
  if (y <= yc) return R.z;
  const dy = y - yc;
  return dy >= R.r ? 0 : R.z - R.r + Math.sqrt(R.r * R.r - dy * dy);
}
/** The front's point at z across and height y: on the nose's surface, or below it, on the skirt (see c165Skirt). */
function frontPoint(c: NoseCtx): (z: number, y: number) => THREE.Vector3 {
  const { surf, tAtY, bb } = c;
  const skirt = skirtFront(c);
  return (z, y) => {
    const u = z / hwAt(y);
    return y >= bb ? surf(tAtY(u, y), u) : skirt(u, y);
  };
}
/** The skirt's front at u across and height y: the nose's plan carried down, set back as the profile's bottom curves back. */
function skirtFront(c: NoseCtx): (u: number, y: number) => THREE.Vector3 {
  const { surf, dir, bb } = c;
  const b0 = lowerBack(C165.bottom);
  return (u, y) => {
    const p = surf(0, u);
    p.x -= dir * (lowerBack(y - yAt(0)) - b0 + setback165(u, y) - setback165(u, bb));
    p.z *= hwAt(y) / hwAt(bb);
    p.y = y;
    return p;
  };
}

/**
 * The coupler's recess: a dark box open at the front and below, its walls straight back from the
 * opening's edge (on the nose from its top down, on the skirt (`skirt`: its points across the
 * opening, cols of them, f down it) on down to its bottom) to an upright back.
 */
function c165Recess(c: NoseCtx): void {
  const { g, dir, xF } = c;
  const Rc = C165.recess;
  const at = frontPoint(c);
  const [y0, y1] = [yAt(C165.skirtBottom), yAt(Rc.top)];
  const yc = y1 - Rc.r;
  const N = 12;
  // (the opening's edge, from its bottom left: up its upright side, round its corner, across its
  // top, round the other corner and down)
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
  // (walls along the edge, none across the open bottom; the back, closed along the skirt's bottom)
  for (let i = 0; i < rim.length - 1; i++) for (const q of [rim[i], rim[i + 1], back[i + 1], rim[i], back[i + 1], back[i]]) pos.push(q.x, q.y, q.z);
  for (const [a, b, d] of THREE.ShapeUtils.triangulateShape(back.map((q) => new THREE.Vector2(q.z, q.y)), [])) for (const q of [back[a], back[b], back[d]]) pos.push(q.x, q.y, q.z);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const m = mesh(geo, mat(0x1c1d1e, { roughness: 0.85, side: THREE.DoubleSide }));
  m.castShadow = false;
  g.add(m);
}

/** The coupler: its shank from the recess's back, its head where the old one's was. */
function c165Coupler(c: NoseCtx): void {
  const { g, xF, dir, couplerY, dark } = c;
  const [x0, x1] = [xF - dir * C165.recess.back, xF + dir * 0.27];
  g.add(box(Math.abs(x1 - x0), 0.24, 0.28, dark, (x0 + x1) / 2, couplerY, 0));
  g.add(box(0.12, 0.38, 0.42, dark, xF + dir * 0.33, couplerY, 0));
}

/**
 * The lamps' recesses in the front, seen from ahead: rounded rectangles (see C165.lamps), each column
 * of the front u across crossing them from `below(u)` to `above(u)` (heights); `u`, where their sides are.
 */
function lampHole(): { u: [number, number]; below: (u: number) => number; above: (u: number) => number; r: number; yl: number } {
  const H = C165.lamps.housing;
  const r = C165.lamps.head.r / 2;
  const yl = yAt((H.y[0] + H.y[1]) / 2);
  const [y0, y1] = H.y.map(yAt);
  const [z0, z1] = H.z;
  const into = (u: number) => {
    const z = Math.abs(u) * hwAt(yl);
    const d = Math.min(r, Math.max(0, z0 + r - z, z - (z1 - r)));
    return r - Math.sqrt(Math.max(0, r * r - d * d));
  };
  return { u: [z0 / hwAt(yl), z1 / hwAt(yl)], below: (u) => y0 + into(u), above: (u) => y1 - into(u), r, yl };
}

/**
 * The rim of the lamps' recess on side e (its points round it, on the front), and its back's place
 * along at each z: upright, and following the front's curve across at the lamps' height, set back
 * from it just far enough to be behind every point of the rim.
 */
function lampRim(c: NoseCtx, e: number): { rim: THREE.Vector3[]; xBack: (z: number) => number } {
  const { surf, tAtY, dir } = c;
  const H = C165.lamps.housing;
  const [y0, y1] = H.y.map(yAt);
  const [z0, z1] = H.z;
  const { r, yl } = lampHole();
  // (round the outline: its corners' quarter circles, so its straight sides between)
  const pts: [number, number][] = [];
  const Q = 8;
  for (const [cz, cy, a0] of [[z1 - r, y0 + r, -90], [z1 - r, y1 - r, 0], [z0 + r, y1 - r, 90], [z0 + r, y0 + r, 180]])
    for (let i = 0; i <= Q; i++) {
      const a = THREE.MathUtils.degToRad(a0 + (90 * i) / Q);
      pts.push([cz + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  pts.push(pts[0]);
  const rim = pts.map(([z, y]) => {
    const u = (e * z) / hwAt(yl);
    return surf(tAtY(u, y), u);
  });
  /** The front's place along at z, at the lamps' height. */
  const front = (z: number) => {
    const u = z / hwAt(yl);
    return surf(tAtY(u, yl), u).x;
  };
  const depth = 0.015 + Math.max(0, ...rim.map((p) => dir * (front(p.z) - p.x)));
  return { rim, xBack: (z) => front(z) - dir * depth };
}

/** The lamps' recesses: walls straight back from the front's edge round each to its back, upright and curved across as the front is, yellow. */
function c165LampRecesses(c: NoseCtx): void {
  const H = C165.lamps.housing;
  const [z0, z1] = H.z;
  const wall = mat(C165.black, { roughness: 0.6 });
  const back = mat(C165.yellow, { roughness: 0.45 });
  for (const e of [-1, 1]) {
    const { rim, xBack } = lampRim(c, e);
    const plate = rim.map((p) => new THREE.Vector3(xBack(p.z), p.y, p.z));
    c.gridMesh(1, rim.length - 1, (i, j) => (i ? plate : rim)[Math.round(j * (rim.length - 1))], wall);
    // (its back across, column by column, between the outline's bottom and top)
    const { below, above, yl } = lampHole();
    c.gridMesh(1, 24, (i, j) => {
      const z = e * (z0 + (z1 - z0) * j);
      const u = z / hwAt(yl);
      return new THREE.Vector3(xBack(z), below(u) + (above(u) - below(u)) * i, z);
    }, back);
  }
}

/**
 * Where the nose's front crosses planes leaning back at 45° across it: the plane through the line
 * across it where the bronze along its top is highest (as high as the sides' stripe's top), going 1 m
 * down for each 1 m back, and those parallel to it. Gives, for the column at u, the height where it
 * crosses the one through `level` at that line.
 */
function frontPlane(c: NoseCtx): ((u: number, level: number) => number) & { levelAt: (y: number) => number } {
  const { surf, tAtY, dir, bb } = c;
  const l1 = yAt(C165.line[1]);
  const xRef = surf(tAtY(0, l1), 0).x;
  const yMax = yAt(C165.top);
  // (found up the column's outline directly, rather than height by height)
  const F = (u: number, t: number) => {
    const p = surf(t, u);
    return p.y + dir * (xRef - p.x);
  };
  const memo = new Map<string, number>();
  const plane = (u: number, level: number) => {
    const key = `${u}:${level}`;
    let y = memo.get(key);
    if (y === undefined) {
      y = F(u, 0) >= level ? bb : Math.min(yMax, surf(bisect(0, 1, (t) => F(u, t) < level, 24)[1], u).y);
      memo.set(key, y);
    }
    return y;
  };
  /** The level of the plane through the front's middle at height y. */
  const levelAt = (y: number) => F(0, tAtY(0, y));
  return Object.assign(plane, { levelAt });
}

/**
 * The nose's own surface, in its colours, each piece only where it shows: yellow up to the face's
 * top edge (the coupler's recess left open: see c165Recess), edged in orange; above it the roof's
 * grey, and beside its rounded corners the sides' green and orange line carried on round.
 */
function c165Surface(c: NoseCtx): { roofCut: (z: number) => number } {
  const { patch, tAtY } = c;
  const { uc, uY, spacing } = yellowFace;
  const E = C165.edging;
  const [l0, l1] = C165.line.map(yAt);
  const plane = frontPlane(c);
  // (the coupler's recess: columns within uR cross it, at the nose's bottom)
  const uR = C165.recess.z / hwAt(c.bb);
  /** Where the column at u leaves the coupler's recess, going up (the nose's bottom if it doesn't cross it). */
  const recessTop = (u: number) => {
    if (!inRecess(u * hwAt(c.bb), c.bb)) return c.bb;
    return bisect(c.bb, yAt(C165.recess.top), (y) => inRecess(u * hwAt(y), y))[1];
  };
  // (the yellow and the bronze drawn nearer than they lie, so where a piece overlaps the green beside
  // it they win, without lifting them off the surface, which would leave a gap at their edges)
  const yellow = mat(C165.yellow, { roughness: 0.45, ...bias(2) });
  const orange = mat(C165.orange, { roughness: 0.45, ...bias(1) });
  const green = mat(C165.green, { roughness: 0.4 });
  const roof = mat(C165.roof, { roughness: 0.7 });
  const at = (y: (u: number) => number) => (u: number) => tAtY(u, y(u));
  const lamp = lampHole();
  // (each edge of the sides' orange line carried on round the nose on a plane: through that edge all
  // along the car, and a line 1 m in towards the middle and 1 m lower; so as the front narrows in
  // the line curves down round its sides, seen from beside, to meet the yellow's top at an angle,
  // seen from ahead)
  const yMax = yAt(C165.top);
  /** The height at its edge (l) of the plane through the surface's point at height y on the column at u. */
  const lean = (u: number, y: number, l: number) => y + hwAt(l) - Math.abs(u) * hwAt(y);
  const memo = new Map<string, number>();
  /** Where the column at u crosses the side stripe's plane through its edge at height l. */
  const stripe = (u: number, l: number) => {
    const key = `${u}:${l}`;
    let y = memo.get(key);
    if (y === undefined) {
      y = lean(u, c.bb, l) >= l ? c.bb : bisect(c.bb, yMax, (h) => lean(u, h, l) < l)[1];
      memo.set(key, y);
    }
    return y;
  };
  // The yellow's top: along the front's top on a plane leaning back at 45° (see frontPlane), as
  // high as the sides' stripe's top, and rounded at its outer corners down into its sides (radius
  // R, measured round the front: seen from ahead, the sides turn back too steeply to round them so).
  // The bronze edges it all the way round, its corners concentric with the yellow's, and meets the
  // sides' stripe, on its own planes (see stripe) all the way, at the yellow's side edge.
  const R = C165.yellowR;
  const arcY = yellowFace.arcTo(uY);
  const [L, LT] = [l1 + C165.frontRise - E, l1 + C165.frontRise];
  /** How far round the front the column at u is from where the yellow's corner starts curving down. */
  const dAt = (u: number) => yellowFace.arcTo(u) - arcY + R;
  /** The yellow's top on the column at u. */
  const yTop = (u: number) => {
    const d = Math.min(R, Math.max(0, dAt(u)));
    return plane(u, L) - R + Math.sqrt(R * R - d * d);
  };
  /** An edge round the yellow's top, on the front's plane through `level` along its top (its corners' radius as much more as that is above it): none beyond their reach. */
  const outer = (u: number, level: number) => {
    const t = plane(u, level) - plane(u, L);
    const d = Math.max(0, dAt(u));
    return d > R + t ? -Infinity : plane(u, L) - R + Math.sqrt((R + t) ** 2 - d * d);
  };
  // (above the bronze, as along the sides, a sliver of green below the roof's grey)
  const lr = yAt(C165.roofFrom);
  const LR = LT + lr - l1;
  /** The bronze's bottom on the column at u: the yellow's top, but never below the sides' stripe's plane. */
  const top = (u: number) => Math.max(Math.abs(u) <= uY ? yTop(u) : -Infinity, stripe(u, l0));
  /** Its top: round the yellow's, or the sides' stripe's where that's higher (the two meeting at a point). */
  const hi = (u: number) => Math.max(outer(u, LT), stripe(u, l1));
  /** The green sliver's top (the roof's grey above), likewise. */
  const grey = (u: number) => Math.max(outer(u, LR), stripe(u, lr));
  // (a column where each edge turns from round the yellow's corner to along the stripe's plane, so
  // the turns are sharp, not cut across between columns)
  const turn = (f: (u: number) => number, u0: number, u1: number) => (f(u0) < 0 === f(u1) < 0 ? [] : [bisect(u0, u1, (u) => f(u) < 0 === f(u0) < 0, 40)[0]]);
  const kinks = [
    ...turn((u) => yTop(u) - stripe(u, l0), uc, uY),
    ...turn((u) => outer(u, LT) - stripe(u, l1), uc, uY),
    ...turn((u) => outer(u, LR) - stripe(u, lr), uc, uY),
  ];
  // (split where the corners start, so a column lies there, at the coupler's recess's sides and at
  // the lamps' recesses' sides)
  const cuts = [-1, -uY, -uc, -uR, uR, uc, uY, 1, ...[-1, 1].flatMap((e) => [...lamp.u, ...kinks].map((u) => e * u))].sort((p, q) => p - q);
  // (each piece reaching a little into its neighbours: each samples their common column at its own
  // heights, which would leave hairline cracks between them)
  const OVER = 0.002;
  for (let k = 1; k < cuts.length; k++) {
    const m = (cuts[k - 1] + cuts[k]) / 2;
    // (except the yellow's own at its side edges, which the green's reach under instead: drawn
    // nearer, the yellow would show past them)
    const own = Math.abs(m) < uY;
    const [a, b] = [own && cuts[k - 1] === -uY ? -uY : Math.max(-1, cuts[k - 1] - OVER), own && cuts[k] === uY ? uY : Math.min(1, cuts[k] + OVER)];
    const n = yellowFace.cols(a, b);
    const bottom = Math.abs(m) < uR ? at(recessTop) : () => 0;
    // (the yellow, round the lamps' recesses: see lampHole)
    // (beside the yellow, the bronze's bottom on the sides' stripe's plane right up to its edge,
    // even where this piece reaches under the yellow)
    const low = own ? top : (u: number) => stripe(u, l0);
    if (!own) patch(() => 0, at(low), a, b, 0, green, spacing, n);
    else {
      if (Math.abs(m) > lamp.u[0] && Math.abs(m) < lamp.u[1]) {
        patch(bottom, at(lamp.below), a, b, 0, yellow, spacing, n);
        patch(at(lamp.above), at(yTop), a, b, 0, yellow, spacing, n);
      } else patch(bottom, at(yTop), a, b, 0, yellow, spacing, n);
      // (green between the yellow's corner and the bronze, where that is held up at the stripe's plane)
      patch(at(yTop), at(top), a, b, 0, green, spacing, n);
    }
    patch(at(low), at(hi), a, b, 0, orange, spacing, n);
    patch(at(hi), at(grey), a, b, 0, green, spacing, n);
    patch(at(grey), () => 1, a, b, 0, roof, spacing, n);
  }
  c165LampRecesses(c);
  return { roofCut: () => 0 };
}

const C165_NOSE: NoseType = {
  body: () => C165.green,
  roughness: 0.4,
  halfWidth: (y) => hwAt(y),
  lift: (_f, yy) => yy,
  profile: c165Profile,
  roof: () => 1,
  openFlanks: true,
  // (its corners rounded back in plan in proportion to its width at each height)
  plan: plan165,
  planDepth: planDepth165,
  front: c165Front,
  logo: c165Logo,
  lamps: c165Lamps,
  couplerY: () => yAt(C165.couplerY),
  coupler: c165Coupler,
  setIn: c165Surface,
  skirt: c165Skirt,
};

export const CLASS_165: UnitType = {
  driverWindow: () => C165.cab.door,
  powerSupply: null,
  nose: C165_NOSE,
  spec: C165_SPEC,
  // (units of three or two cars: as few as make the train, none shorter than two where it can be)
  form: unitRun((n) => rankedUnits(n, { 3: 0, 2: 0, 1: 1 })),
  build: make165Car,
  ownBogies: true,
  endWheelbase: C165.wheelbase,
  inset: c165Inset,
  single: c165Single,
  plainAxles: true,
  halfWidth: hwAt,
  gangway: gangway(),
  doors: (c) => c165Layout(c).doors.filter((d) => !d.driver).map((d) => d.x),
};

// (shared with the Class 387, which has the same section and livery)
export { C165, SECTION_165, gangway as gangway165 };
