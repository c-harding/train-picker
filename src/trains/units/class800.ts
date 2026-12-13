import * as THREE from 'three';
import { GWR_GREEN } from '../../brands';
import { letterFont, letterGeometry } from '../../wallLetters';
import { stock } from '../../stock';
import { bias, bisect, box, flatOn, mat, mesh, meshFrom } from '../../util';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';
import type { Car, CarEnds, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { BAND_GLASS, RJ } from '../liveries';
import { addSnowplough, dualLampMaterial, fillWindows, lampMaterial, lampOn, roundedRectGeo } from '../kit/parts';
import { addGangwaySurround } from '../kit/carriage';
import { addDbLogo, addFittedLetters, branded } from '../kit/lettering';
import { addUnitPantograph } from '../kit/pantograph';
import { bogieInset, UNIT_WHEEL_R, unitBody, unitRun, unitRunningGear, type UnitSpec } from '../kit/units';
import { buildNose, type NoseCtx, type NoseFrame, type NoseType, noseDbLogo, skirtFlankX, skirtOutline } from '../kit/nose';
import { C180, gangway, heightAt, HW, hwAt, nosePiece, SECTION, sectionOutline, yAt } from './class180';

/**
 * The Class 800 IET: units of up to nine cars, each on two bogies of its own, on the Class 180's
 * section (its sides, steps and windows' rounding). Heights above the rails; lengths along a car
 * from its body's end (or the nose's tip). Measured off a side diagram where not marked
 * (unverified).
 */
const C800 = {
  green: GWR_GREEN, orange: 0xc8641c, yellow: C180.yellow, black: 0x141515, well: 0x2b2d2e, boxes: 0x4a4d50, under: 0x3a3b3c, doorGrey: 0x6a6f74, silver: 0xc4c8cc,
  /** The roof: a flat well down the middle as wide as the black band over the nose (its half-width), boxes standing in it up to the section's own curve, their ends upright. */
  roofBand: 0.9,
  /** How far below the track's middle (rail top) the line the nose's band's edge planes meet in lies. */
  bandApex: 1.0,
  /**
   * The roof's boxes: on a middle car one near each end (from, to: in from the body's end); on a cab car one back
   * from over the cab's bogie's middle, where the black roof begins, to `cab` of the way from there to the end of the
   * pantograph's clear well (see pantoClear): as a side-view diagram has it.
   */
  roofBoxes: { middle: [2.3, 7.2], cab: 0.13 },
  /** The gap between coupled units' noses' tips: none, the cab cars' lengths being over their couplers (unverified). */
  unitGap: 0,
  /** The pantograph: in from the body's end at the cab cars' joint ends (nearer, down to pantoMin, only on a car too short: see c800PantoX); how far past it towards the nose its well is kept clear (its folded knee 1.5 m on, and some: as the Allegra's well). */
  panto: 2.5, pantoClear: 1.75, pantoMin: 1.0,
  /** On a one-car unit with one door a side, the least its windows keep from it (unverified). */
  singleGap: 0.3,
  /** The orange line along the top of the sides and across the nose (bottom, top). */
  line: [3.165, 3.195],
  /** The side windows (bottom, top), their width and the pillars between, their corners' radius; how far they keep from the doors (and on a cab car too short for one so, at least: unverified); their thin black border. */
  win: [2.15, 2.7], window: 1.4, pillar: 0.6, winR: 0.1, fromDoor: 1.45, minFromDoor: 0.15, winBorder: 0.025,
  /** The passenger doors: width, bottom, top, how far they're set in, the opening's walls silver (unverified); their window (width, bottom, top); how far in from the body's end at a joint (to its edge), and on a short car at least (unverified). */
  door: { w: 0.9, y: [1.2, 3.05], depth: 0.05, pane: { w: 0.5, y: [2.09, 2.82] }, joint: 1.1, minJoint: 0.2 },
  /** At a cab end, from the tip: the passenger door's middle; the driver's door's middle and width, its window (width, bottom, top); its handrails (how far out from its edges, bottom, top). */
  cab: { door: 8.05, driver: 4.7, driverW: 0.6, driverPane: { w: 0.32, y: [2.32, 2.9], r: 0.05 }, rails: { out: 0.1, y: [1.5, 2.65] } },
  /**
   * The cab's side window ahead of the driver's door (from a photo): its back upright, the driver's
   * door's width ahead of the door; its bottom level with the middle of the door's window; its top
   * following where the side starts to curve (its top, then the nose's curve), its black border's
   * outer edge on that line, down to where it meets the bottom in a point. Its top back corner and
   * its point rounded as the driver's door's window's; its top front and bottom back corners as far
   * as they go short of those curves. The border's width.
   */
  sideWin: { border: 0.025 },
  /** The nose's side profile down its middle: (setback from the tip, height) points, above its foot (where it stands upright: see c800Profile). */
  profile: [[0.06, 1.35], [0.15, 1.5], [0.28, 1.67], [0.45, 1.84], [0.64, 2.01], [0.85, 2.18], [1.08, 2.35], [1.33, 2.52], [1.6, 2.69], [1.88, 2.86], [2.16, 3.03], [2.44, 3.2], [2.8, 3.37], [3.2, 3.54], [3.75, 3.7], [4.25, 3.76], [4.7, 3.77]] as [number, number][],
  /** How far the nose rounds back in plan at its widest. */
  planRound: 1.3,
  /**
   * The front: the windscreen (bottom, top: both level), in a black border as wide as the gap
   * between its top and the orange line. The band down the nose (see bandZ): the windscreen fills it, yellow below it on down
   * the skirt, black above it.
   */
  front: { screen: [2.3, 3.12] },
  /** The headlights beside the band (see sidePanel): the lamps' radii, the upper white only, the lower red too; how far their openings reach past them; the gap kept round the openings, to each other and to the black panel's edges. The one above the windscreen: its opening's width (and its height, seen from ahead), its top corners' radius, the lamp's radius (see topLamp). */
  lamps: { upper: 0.06, lower: 0.09, rim: 0.02, margin: 0.03, top: { w: 0.28, r: 0.06, lamp: 0.09 } },
  /** The logo below the windscreen: its middle's height and its height. */
  logo: [2.08, 0.2],
  /** The skirt: its bottom; where it's full depth along the flanks (behind the tip). */
  skirtBottom: 0.45, skirtFull: 1.6,
  /** Where two units couple, their noses cut off on an upright plane: from where the nose's middle is at height `from`, this share of the way on back to the windscreen's front-most point (its bottom's middle). See c800CutY. */
  cut: { from: 1.75, toScreen: 1 / 3 },
  /** The underframe's boxes' bottom, how far in their sides slope by it; the steps under the doors' thickness. */
  underBottom: 0.45, underSlope: 0.3, stepH: C180.stepH,
  /** The bogies' wheelbase and their centres in from a middle car's end. */
  wheelbase: 2.6, bogieIn: 4.85,
  /** A middle car's length, a cab car's: between coupling points (a cab car's from its tip), as published; a 5-car unit's 129.7 m and a 9-car's 233.7 m are their sums. */
  middle: 26.0, cabCar: 25.85,
};

/** The roof's well floor: where the section is as wide as the black band. */
const wellY = () => heightAt(C800.roofBand);

const C800_SPEC: UnitSpec = {
  dim: { bodyBottom: yAt(C180.bottom), eaves: yAt(SECTION.yRoof), roofRise: C180.top - SECTION.yRoof, planRound: C800.planRound, nose: C800.profile.at(-1)![0], jointGap: 0.8 /* unverified */, width: 2 * HW },
  cabExtra: C800.cabCar - C800.middle,
  endBogie: 5.1,
};

/**
 * The band down the nose's half-width at height y: its edges on the planes through the roof's
 * well's edges and a line along the track's middle bandApex below it (seen from ahead, lines from
 * the edges down to a point below the track); on the roof, the well's width.
 */
function bandZ(y: number): number {
  const y0 = yAt(-C800.bandApex);
  return C800.roofBand * Math.min(1, (y - y0) / (wellY() - y0));
}

/**
 * A car's doors (passenger or driver's: middle, width) and its windows' span. At a cab, its passenger door only if
 * two windows fit beside it, and its driver's door only if one does. Passenger doors kept on the straight side,
 * where they can be set in (not on a nose's flanks); the windows kept clear of the doors, the doors at the
 * joints moved nearer the ends (down to C800.door.minJoint) on a car too short for a window between them, and
 * on a cab car still too short even without its driver's door the windows nearer the doors (down to
 * C800.minFromDoor), narrower if need be.
 */
function c800Layout(c: CarEnds): { doors: { x: number; w: number; driver: boolean; flush?: boolean }[]; span: [number, number]; walls: [number, number][]; mirror: boolean } {
  const [xa, xb] = unitBody(c);
  const tip = c.len / 2;
  const D = C800.door;
  const pr = consist.dim.planRound!;
  const [sa, sb] = [c.cabRear ? xa + pr : xa, c.cabFront ? xb - pr : xb];
  /** The layout with a cab's doors (all, the driver's only, or none). */
  const lay = (cabDoors: 'all' | 'driver' | 'passenger' | 'right' | 'none', joint: number = D.joint, gap: number = C800.fromDoor, doorAt?: number) => {
    const doors: { x: number; w: number; driver: boolean; flush?: boolean }[] = [];
    const walls: [number, number][] = [];
    /** An end's doors, and where the room for windows starts (e: +1 the front). */
    const end = (e: number, cab: boolean, bodyEnd: number) => {
      if (!cab) {
        // (back towards the end if it would reach the other end's nose's flanks)
        const x0 = bodyEnd - e * (joint + D.w / 2);
        const x = e < 0 ? Math.min(x0, sb - 0.1 - D.w / 2) : Math.max(x0, sa + 0.1 + D.w / 2);
        doors.push({ x, w: D.w, driver: false });
        return x - (e * D.w) / 2;
      }
      const [xd, xp] = [e * (tip - C800.cab.driver), e * (tip - C800.cab.door)];
      // (with no doors, room up to where the driver's door's far edge would have been)
      if (cabDoors === 'none') return xd + (e * C800.cab.driverW) / 2;
      // (one door only, at the front: with the far side mirrored, each side's right-hand end)
      if (cabDoors === 'right' && e < 0) return xd + (e * C800.cab.driverW) / 2;
      // (a passenger door only, no driver's: as near the nose as the straight side lets it be)
      if (cabDoors === 'passenger' || cabDoors === 'right') {
        // (doorAt: how far from the middle, if moved)
        const x = doorAt !== undefined ? e * doorAt : (e > 0 ? sb : sa) - e * (0.1 + D.w / 2);
        // (past where the nose's flanks begin, on them: flush with the side, not set in it)
        doors.push({ x, w: D.w, driver: false, flush: x + D.w / 2 > sb + 1e-6 || x - D.w / 2 < sa - 1e-6 });
        return x - (e * D.w) / 2;
      }
      doors.push({ x: xd, w: C800.cab.driverW, driver: true });
      if (cabDoors === 'driver') return xd - (e * C800.cab.driverW) / 2;
      doors.push({ x: xp, w: D.w, driver: false });
      // (the logo's wall between them)
      const [a, b] = [xd - (e * C800.cab.driverW) / 2, xp + (e * D.w) / 2];
      walls.push([Math.min(a, b), Math.max(a, b)]);
      return xp - (e * D.w) / 2;
    };
    const a = end(-1, c.cabRear, xa);
    const b = end(1, c.cabFront, xb);
    const span: [number, number] = [a + gap, b - gap];
    return { doors, walls, span, n: fillWindows(span[0], span[1], C800.window, C800.pillar).length };
  };
  /** The layout, its joints' doors moved nearer the ends if that lets a window fit between (and if squeezing, then the windows nearer the doors). */
  const layFit = (cabDoors: 'all' | 'driver' | 'passenger' | 'right' | 'none', squeeze = false) => {
    const L = lay(cabDoors);
    const joints = Number(!c.cabFront) + Number(!c.cabRear);
    if (L.n || !joints) return L;
    const short = C800.window - (L.span[1] - L.span[0]);
    const joint = Math.max(D.minJoint, D.joint - short / joints);
    const nearer = lay(cabDoors, joint);
    if (nearer.n) return nearer;
    // (at a cab, with the doors as near the ends as they go, the windows less far from them, as far as needed, so one fits)
    if (!squeeze) return L;
    const room = nearer.span[1] - nearer.span[0] + 2 * C800.fromDoor;
    const closer = lay(cabDoors, joint, Math.max(C800.minFromDoor, (room - C800.window) / 2));
    return closer.n ? closer : L;
  };
  // (a car with a cab at both ends, a unit of its own, has no driver's doors: its passenger doors nearer the noses)
  const single = c.cabFront && c.cabRear;
  // (on a one-car unit: two doors where two windows fit between them, else one, its windows beside it: see below)
  const room = sb - sa - 0.2;
  let singleDoors: 'passenger' | 'right' | 'none' = room >= D.w ? 'right' : 'none';
  let L = layFit(single ? singleDoors : 'all');
  // (doors moved nearer the noses, as far as where the driver's doors would be, so the windows fit: as far from
  // them as the doors' windows usually keep, else no nearer than C800.singleGap)
  const W = C800.window;
  const most = tip - C800.cab.driver + C800.cab.driverW / 2 - D.w / 2;
  const usual = sb - 0.1 - D.w / 2;
  // (two doors with two windows between them, where they fit so)
  if (single) {
    const need = 2 * W + C800.pillar;
    const x = need / 2 + C800.fromDoor + D.w / 2;
    const g = x <= most ? C800.fromDoor : most - D.w / 2 - need / 2;
    const T = g >= C800.singleGap ? lay('passenger', D.joint, g, Math.max(Math.min(x, most), usual)) : null;
    if (T && T.n >= 2) {
      L = T;
      singleDoors = 'passenger';
    }
  }
  // (else one door, two windows beside it, else one)
  if (single && singleDoors !== 'passenger') {
    const left = -(tip - C800.cab.driver) - C800.cab.driverW / 2;
    for (const k of [2, 1]) {
      const need = k * W + (k - 1) * C800.pillar;
      const x = left + 2 * C800.fromDoor + need + D.w / 2;
      const g = x <= most ? C800.fromDoor : (most - D.w / 2 - left - need) / 2;
      if (g < C800.singleGap) continue;
      const at = Math.max(Math.min(x, most), usual);
      const T = lay('right', D.joint, g, at);
      if (T.n >= k) {
        L = T;
        singleDoors = 'right';
        break;
      }
    }
  }
  const cab = c.cabFront || c.cabRear;
  if (cab && !single && L.n < 2) L = layFit('driver');
  // (a one-car unit keeps what doors it has room for, window or not)
  const keep = single && singleDoors !== 'none';
  if (cab && !keep && L.n < 1) L = layFit('none');
  // (only then, with no driver's door either, the window nearer the doors)
  if (cab && !keep && L.n < 1) L = layFit('none', true);
  L.doors.sort((p, q) => p.x - q.x);
  return { doors: L.doors, span: L.span, walls: L.walls, mirror: single && singleDoors === 'right' };
}

/** The roof's boxes along a car (from, to), and the black curved roof at its cab ends (from the box's end to the flanks). */
function roofBoxes(c: CarEnds, sa: number, sb: number): { boxes: [number, number][]; caps: [number, number][] } {
  const [xa, xb] = unitBody(c);
  const R = C800.roofBoxes;
  const caps: [number, number][] = [];
  const front = c800CabRoof(c, true);
  const rear = c800CabRoof(c, false);
  // (the black curved roof from where the black begins to where the nose's flanks do: past there it's the nose's band, see c800RoofBand)
  if (c.cabRear) caps.push([sa, -rear.black]);
  if (c.cabFront) caps.push([front.black, sb]);
  let boxes: [number, number][];
  if (!c.cabFront && !c.cabRear) boxes = [[xa + R.middle[0], Math.min(xa + R.middle[1], 0)], [Math.max(xb - R.middle[1], 0), xb - R.middle[0]]];
  else boxes = [[c.cabRear ? -rear.box : front.start, c.cabFront ? front.box : -rear.start]];
  // (a one-car unit's box between its pantographs' wells: see c800SingleWell)
  if (c.cabFront && c.cabRear) boxes = [[-c800SingleWell(c, false), c800SingleWell(c, true)]].filter(([p, q]) => q - p >= 0.5) as [number, number][];
  return { boxes: boxes.filter(([p, q]) => q > p), caps: caps.filter(([p, q]) => q > p) };
}

/**
 * A one-car unit's pantographs: as a longer unit's, at each end directly behind where the roof starts sloping down
 * to the nose (`behind` in from there), folding towards the middle, in a well from there to the end of its clear
 * well (see pantoClear). Its base (or with `inner`, its well's inner end), as a distance from the middle towards
 * that end; on a car too short for both, only the front one (null at the rear).
 */
const SINGLE_BEHIND = 0.7;
function c800SinglePanto(c: CarEnds, front: boolean): number | null {
  const nose = c.len / 2 - consist.dim.nose;
  if (!front && nose < SINGLE_BEHIND + C800.pantoClear) return null;
  return nose - SINGLE_BEHIND;
}
/** A one-car unit's well's inner end at an end (distance from the middle towards it): where the box there ends (none at the rear on a car too short for a pantograph there: there the box runs on to the nose). */
function c800SingleWell(c: CarEnds, front: boolean): number {
  const x = c800SinglePanto(c, front);
  return x === null ? c.len / 2 - consist.dim.nose : x - C800.pantoClear;
}

/**
 * Where a pantograph stands on the well's floor at a cab car's joint end (local x): C800.panto in from the gangway,
 * or (on a car so short its clear well would reach where the roof starts curving down to the far cab's nose) nearer
 * the gangway, as far as it needs, but no nearer than `pantoMin`.
 */
function c800PantoX(c: CarEnds, front: boolean): number {
  const [xa, xb] = unitBody(c);
  const cab = front ? c.cabRear : c.cabFront;
  const reach = cab ? c800WellTo(c, !front, true) - C800.pantoClear : Infinity;
  // (its clear well's end, as a distance towards that cab, is fromEnd + pantoClear in from the gangway's)
  const fromEnd = Math.max(C800.pantoMin, Math.min(C800.panto, front ? reach + xb : reach - xa));
  return front ? xb - fromEnd : xa + fromEnd;
}

/**
 * How far towards a cab end the roof's well runs (distance from the car's middle): to where the nose's flanks begin,
 * or on to the end of the pantograph's clear well if that's further, but (or with `most`, at most) no further than
 * where the roof starts curving down to the nose.
 */
function c800WellTo(c: CarEnds, front: boolean, most = false): number {
  const nose = c.len / 2 - consist.dim.nose;
  // (a one-car unit's well at each end runs to where the roof starts sloping: see c800SinglePanto)
  if (most || (c.cabFront && c.cabRear)) return nose;
  const flanks = nose - consist.dim.planRound!;
  const other = front ? c.cabRear : c.cabFront;
  const clear = other ? -Infinity : (front ? c800PantoX(c, false) : -c800PantoX(c, true)) + C800.pantoClear;
  return Math.max(flanks, Math.min(clear, nose));
}

/** Where a cab end's black roof begins (distance from the car's middle towards it): over its bogie's middle, or on a car so short that's under the nose itself, where the nose's flanks begin. */
function c800BlackFrom(c: CarEnds, front: boolean): number {
  const tip = c.len / 2;
  const nose = consist.dim.nose;
  const inset = bogieInset(c, front);
  return inset < nose ? tip - nose - consist.dim.planRound! : tip - inset;
}

/**
 * A cab end's roof (as distances from the car's middle towards that cab): where the grey box begins, `cab` of the
 * way from the end of the pantograph's clear well to where it ends; where it ends, over the cab's bogie's middle (on
 * a car so short that's under the nose itself, where the nose's flanks begin); where the black roof begins: there,
 * or where that's short of the clear well, at the well's end, the black cut back to leave the pantograph room (none
 * at all if the well runs on past the nose's flanks). No box where it would begin as or after it ends.
 */
function c800CabRoof(c: CarEnds, front: boolean): { start: number; box: number; black: number } {
  const tip = c.len / 2;
  // (a one-car unit: its box ends at its pantograph's well, the black begins where the roof starts sloping)
  if (c.cabFront && c.cabRear) return { start: -tip, box: c800SingleWell(c, front), black: tip - consist.dim.nose };
  const box = c800BlackFrom(c, front);
  // (the pantograph at the other end, folding this way; on a car with a cab at both ends, none)
  const other = front ? c.cabRear : c.cabFront;
  const clear = other ? -Infinity : (front ? c800PantoX(c, false) : -c800PantoX(c, true)) + C800.pantoClear;
  return { start: other ? -tip : clear + C800.roofBoxes.cab * (box - clear), box, black: Math.max(box, clear) };
}

/** The section above the roof's well floor, standing `proud` off the roof's arch. */
function capOutline(proud: number): [number, number][] {
  const y0 = wellY();
  const yO = yAt(SECTION.yO);
  return sectionOutline([y0]).filter(([, y]) => y >= y0 - 1e-9).map(([z, y]) => {
    if (y <= y0 + 1e-9) return [z, y];
    const r = Math.hypot(z, y - yO);
    return [(z * (r + proud)) / r, yO + ((y - yO) * (r + proud)) / r];
  });
}

/** The roof's cap swept from x0 to x1, standing `proud` off the roof. */
function capSweep(g: THREE.Group, x0: number, x1: number, proud: number, m: THREE.Material): void {
  const [a, b] = [capOutline(proud), capOutline(proud)];
  const pos: number[] = [];
  const idx: number[] = [];
  const n = a.length;
  for (const [x, pts] of [[x0, a], [x1, b]] as const) for (const [z, y] of pts) pos.push(x, y, z);
  for (let j = 0; j < n - 1; j++) idx.push(j, n + j, n + j + 1, j, n + j + 1, j + 1);
  g.add(meshFrom(pos, idx, m));
}

/** A Class 800 car: green, the roof's well dark, its boxes grey, its grey doors set in, the orange line along its top. */
function make800Car(c: UnitCar, index: number): Car {
  const D = consist.dim;
  const g = new THREE.Group();
  const onSide = flatOn(g, HW);
  const green = mat(C800.green, { roughness: 0.4 });
  const glass = mat(BAND_GLASS, { roughness: 0.15, metalness: 0.2, ...bias(4) });
  const dark = mat(C800.under, { roughness: 0.8 });
  const [xa, xb] = unitBody(c);
  const pr = D.planRound!;
  // (at a cab, on to where the nose's flanks begin)
  const sa = c.cabRear ? xa + pr - 0.005 : xa;
  const sb = c.cabFront ? xb - pr + 0.005 : xb;

  // The body: green up to the roof's well, its floor flat across
  const yW = wellY();
  // (the passenger doors' openings, the doors set in them: along, and their bottom and top, among the section's heights)
  const L = c800Layout(c);
  const [oy0, oy1] = C800.door.y.map(yAt);
  /** Where something laid out at x is on a side: the far side (−1) mirrored, end for end, on a one-door car (see c800Layout). */
  const sx = (x: number, side: number) => (L.mirror && side < 0 ? -x : x);
  const openingsOf = (side: number) => L.doors.filter((d) => !d.driver && !d.flush).map((d): [number, number] => [sx(d.x, side) - d.w / 2, sx(d.x, side) + d.w / 2]).sort((a, b) => a[0] - b[0]);
  const openings = [...openingsOf(1), ...(L.mirror ? openingsOf(-1) : [])].sort((a, b) => a[0] - b[0]);
  const pts = sectionOutline([yW, oy0, oy1]);
  const iW = pts.findIndex(([, y]) => y >= yW - 1e-9);
  const side = pts.slice(0, iW + 1);
  // (the end's outline up to the well: one side up, across the well's floor, the other down)
  const well: [number, number][] = [...side, ...[...side].reverse().map(([z, y]): [number, number] => [-z, y])];
  /** The side from x0 to x1, where `open`, only above and below the doors' openings. */
  const sweepSide = (x0: number, x1: number, e: number, open: boolean) => {
    const ps: number[] = [];
    const idx: number[] = [];
    const n = side.length;
    for (const x of [x0, x1]) for (const [z, y] of side) ps.push(x, y, e * z);
    // (mirrored, the left side's triangles wound the other way round, so it faces out too)
    for (let j = 0; j < n - 1; j++) {
      if (open && side[j][1] >= oy0 - 1e-9 && side[j + 1][1] <= oy1 + 1e-9) continue;
      idx.push(...(e > 0 ? [j, n + j, n + j + 1, j, n + j + 1, j + 1] : [j, n + j + 1, n + j, j, j + 1, n + j + 1]));
    }
    g.add(meshFrom(ps, idx, green));
  };
  for (const e of [-1, 1]) {
    let x = sa;
    for (const [p, q] of openingsOf(e)) {
      if (p > x) sweepSide(x, p, e, false);
      sweepSide(p, q, e, true);
      x = q;
    }
    if (sb > x) sweepSide(x, sb, e, false);
  }
  // (the well's floor, across between the sides' tops, its edges split where theirs are, so they meet without cracks)
  {
    const [wa, wb] = [c.cabRear ? -c800WellTo(c, false) : sa, c.cabFront ? c800WellTo(c, true) : sb];
    const xs = wb > wa ? [wa, ...openings.flat().filter((x) => x > sa && x < sb), wb] : [];
    const zW = hwAt(yW);
    const ps: number[] = [];
    const idx: number[] = [];
    xs.forEach((x, i) => {
      ps.push(x, yW, zW, x, yW, -zW);
      if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i + 1, 2 * i - 2, 2 * i + 1, 2 * i);
    });
    g.add(meshFrom(ps, idx, mat(C800.well, { roughness: 0.7, side: THREE.DoubleSide })));
  }
  /** An opening's walls, silver, from the side straight in to its door: top and either end (its bottom the step's). */
  const reveal = (xa: number, xb: number, e: number) => {
    const D = C800.door.depth;
    const pos: number[] = [];
    const P = (x: number, y: number, inset: number) => new THREE.Vector3(x, y, e * (hwAt(y) - inset));
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, facing: THREE.Vector3) => {
      const flip = b.clone().sub(a).cross(c.clone().sub(a)).dot(facing) < 0;
      for (const v of flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) pos.push(v.x, v.y, v.z);
    };
    quad(P(xa, oy1, 0), P(xb, oy1, 0), P(xb, oy1, D), P(xa, oy1, D), new THREE.Vector3(0, -1, 0));
    const ys = side.map(([, y]) => y).filter((y) => y >= oy0 - 1e-9 && y <= oy1 + 1e-9);
    for (const [x, f] of [[xa, 1], [xb, -1]] as const)
      for (let i = 1; i < ys.length; i++) quad(P(x, ys[i - 1], 0), P(x, ys[i], 0), P(x, ys[i], D), P(x, ys[i - 1], D), new THREE.Vector3(f, 0, 0));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    g.add(mesh(geo, mat(C800.silver, { roughness: 0.3, metalness: 0.6 })));
  };
  for (const e of [-1, 1]) for (const [p, q] of openingsOf(e)) reveal(p, q, e);
  g.add(box(sb - sa, 0.02, 2 * hwAt(D.bodyBottom), dark, (sa + sb) / 2, D.bodyBottom + 0.01, 0));
  // (the boxes on the roof, their ends upright; at a cab end the curved roof, black, on to the nose)
  const { boxes, caps } = roofBoxes(c, sa, sb);
  const boxMat = mat(C800.boxes, { roughness: 0.6 });
  const black = mat(C800.black, { roughness: 0.7 });
  // (a little proud of the roof, where they run on over the nose's flanks' tops)
  const proud = 0.01;
  const boxEnd = new THREE.Shape(capOutline(proud).map(([z, y]) => new THREE.Vector2(z, y)));
  for (const [p, q] of boxes) {
    capSweep(g, p, q, proud, boxMat);
    for (const [x, e] of [[p, -1], [q, 1]] as const) g.add(mesh(new THREE.ShapeGeometry(boxEnd).rotateY((e * Math.PI) / 2), boxMat, x, 0, 0));
  }
  for (const [p, q] of caps) capSweep(g, p, q, 0, black);
  // (on a cab car too short for a box to reach the nose, the well closed where the nose's flanks begin: upright, black)
  // (and where the black is cut back clear of the pantograph's well, it closed there)
  for (const front of [true, false]) {
    if (!(front ? c.cabFront : c.cabRear)) continue;
    const { box: q, black: k } = c800CabRoof(c, front);
    const at = Math.min(k, c800WellTo(c, front));
    // (none where there's no well behind it: on a car so short the far nose's flanks begin there or nearer)
    const far = (front ? c.cabRear : c.cabFront) ? -c800WellTo(c, !front) : -Infinity;
    if (at <= far + 1e-6) continue;
    if (q >= at - 1e-6 && boxes.length) continue;
    // (flush with the black band over the nose it meets, not proud as the boxes are)
    const wellEnd = new THREE.Shape(capOutline(0.004).map(([z, y]) => new THREE.Vector2(z, y)));
    g.add(mesh(new THREE.ShapeGeometry(wellEnd).rotateY(front ? -Math.PI / 2 : Math.PI / 2), black, front ? at : -at, 0, 0));
  }
  // (its ends at the gangways closed, in grey as the Railjet's)
  const endShape = new THREE.Shape(well.map(([z, y]) => new THREE.Vector2(z, y)));
  for (const [cab, x, e] of [[c.cabFront, sb, 1], [c.cabRear, sa, -1]] as const) {
    if (cab) continue;
    const geo = new THREE.ShapeGeometry(endShape).rotateY(e > 0 ? Math.PI / 2 : -Math.PI / 2);
    g.add(mesh(geo, mat(RJ.anthracite, { roughness: 0.6 }), x, 0, 0));
    addGangwaySurround(g, x, e, gangway(), mat(C180.roof, { roughness: 0.6 }), glass);
  }
  // (the pantographs at the joint ends, on the well's floor)
  // (in the well's middle, on a car too short for it to stand its usual way in from the end)
  if (c.pantoFront && !c.cabFront) addUnitPantograph(g, c800PantoX(c, true), -1, c.pantoFront === 'raised', yW);
  if (c.pantoRear && !c.cabRear) addUnitPantograph(g, c800PantoX(c, false), 1, c.pantoRear === 'raised', yW);
  // (a one-car unit's at its ends: see c800SinglePanto)
  if (c.cabFront && c.cabRear)
    for (const [front, state] of [[true, c.pantoFront], [false, c.pantoRear]] as const) {
      const x = c800SinglePanto(c, front);
      if (state && x !== null) addUnitPantograph(g, front ? x : -x, front ? -1 : 1, state === 'raised', yW);
    }

  /** A panel on a side from x0 to x1, y0 to y1, standing `out` from it, its corners rounded by r: bent to the section. */
  const panel = (x0: number, x1: number, y0: number, y1: number, m: THREE.Material, side: number, out: number, r = 0) => {
    const geo = r ? roundedRectGeo(x1 - x0, y1 - y0, r, 6) : new THREE.PlaneGeometry(x1 - x0, y1 - y0, 1, Math.max(1, Math.ceil((y1 - y0) / 0.03)));
    const yc = (y0 + y1) / 2;
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, hwAt(yc + p.getY(i)) - HW);
    // (lit as bent, as the body under it is)
    geo.computeVertexNormals();
    onSide(geo, m, (x0 + x1) / 2, yc, side, out);
  };

  // The underframe: a box inboard of each bogie, its sides sloping in to its bottom; the steps under the doors
  const single = c800Single(c);
  const clear = (single ? 0 : C800.wheelbase / 2) + UNIT_WHEEL_R + 0.2;
  const [u0, u1] = [-c.len / 2 + bogieInset(c, false) + clear, c.len / 2 - bogieInset(c, true) - clear];
  const underTop = D.bodyBottom;
  const yB = yAt(C800.underBottom);
  const zTop = hwAt(underTop) - 0.2;
  const section = new THREE.Shape([new THREE.Vector2(-zTop, underTop), new THREE.Vector2(zTop, underTop), new THREE.Vector2(zTop - C800.underSlope, yB), new THREE.Vector2(-zTop + C800.underSlope, yB)]);
  // (each two fifths of the room between the bogies, a fifth between them)
  const len = 0.4 * (u1 - u0);
  if (len > 0.5) {
    for (const x0 of [u0, u1 - len]) {
      const geo = new THREE.ExtrudeGeometry(section, { depth: len, bevelEnabled: false }).rotateY(Math.PI / 2);
      g.add(mesh(geo, dark, x0, 0, 0));
    }
  }
  const stepMat = mat(C180.step, { roughness: 0.7 });
  // (from inside the body's bottom edge out almost to its widest)
  const [zIn, zOut] = [hwAt(D.bodyBottom) - 0.05, HW - 0.03];
  for (const d of L.doors) for (const side of [-1, 1]) g.add(box(d.w, C800.stepH, zOut - zIn, stepMat, sx(d.x, side), yAt(d.driver ? C800.door.y[0] + 0.1 : C800.door.y[0]) - C800.stepH / 2, (side * (zIn + zOut)) / 2));

  const [w0, w1] = C800.win.map(yAt);
  const B = C800.winBorder;
  const frame = mat(0x111214, { roughness: 0.5, ...bias(3) });
  const doorMat = mat(C800.doorGrey, { roughness: 0.45, metalness: 0.2, ...bias(2) });
  const seam = mat(0x06120d, { roughness: 0.6, ...bias(3) });
  const rail = mat(C800.silver, { roughness: 0.3, metalness: 0.6 });
  const orange = mat(C800.orange, { roughness: 0.45, ...bias(2) });
  const spans = fillWindows(L.span[0], L.span[1], C800.window, C800.pillar);
  for (const side of [-1, 1]) {
    // The orange line along the top
    panel(sa, sb, yAt(C800.line[0]), yAt(C800.line[1]), orange, side, 0.004);
    for (const laid of L.doors) {
      const d = { ...laid, x: sx(laid.x, side) };
      const [x0, x1] = [d.x - d.w / 2, d.x + d.w / 2];
      if (!d.driver) {
        // A passenger door: grey, set in (its opening's walls silver: see reveal); its window rounded as the side windows are
        const [d0, d1] = C800.door.y.map(yAt);
        // (a door on the nose's flanks flush with them, standing just proud)
        const back = d.flush ? 0.002 : -C800.door.depth;
        panel(x0, x1, d0, d1, doorMat, side, back + 0.001);
        const [p0, p1] = C800.door.pane.y.map(yAt);
        const [q0, q1] = [d.x - C800.door.pane.w / 2, d.x + C800.door.pane.w / 2];
        panel(q0 - B, q1 + B, p0 - B, p1 + B, frame, side, back + 0.006, C800.winR + B);
        panel(q0, q1, p0, p1, glass, side, back + 0.009, C800.winR);
        continue;
      }
      // The driver's door: green, outlined by its seams, a small window up top, a handrail each side
      const [d0, d1] = [yAt(C800.door.y[0] + 0.1), yAt(C800.door.y[1])];
      const s = 0.02;
      panel(x0, x0 + s, d0, d1, seam, side, 0.006);
      panel(x1 - s, x1, d0, d1, seam, side, 0.006);
      panel(x0, x1, d1 - s, d1, seam, side, 0.006);
      panel(x0, x1, d0, d0 + s, seam, side, 0.006);
      const P = C800.cab.driverPane;
      panel(d.x - P.w / 2 - B, d.x + P.w / 2 + B, yAt(P.y[0]) - B, yAt(P.y[1]) + B, frame, side, 0.009, P.r + B);
      panel(d.x - P.w / 2, d.x + P.w / 2, yAt(P.y[0]), yAt(P.y[1]), glass, side, 0.012, P.r);
      const [r0, r1] = C800.cab.rails.y.map(yAt);
      // (bent to follow the side in)
      for (const xr of [x0 - C800.cab.rails.out, x1 + C800.cab.rails.out]) {
        const pts = Array.from({ length: 9 }, (_, k) => {
          const y = r0 + ((r1 - r0) * k) / 8;
          return new THREE.Vector3(xr, y, side * (hwAt(y) + 0.04));
        });
        g.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.0125, 6), rail));
      }
    }
    // The windows
    for (const w0_ of spans) {
      const w = { ...w0_, x: sx(w0_.x, side) };
      panel(w.x - w.w / 2 - B, w.x + w.w / 2 + B, w0 - B, w1 + B, frame, side, 0.01, C800.winR + B);
      panel(w.x - w.w / 2, w.x + w.w / 2, w0, w1, glass, side, 0.012, C800.winR);
    }
  }

  // The logo on the wall between the driver's door and the first passenger door: white, the green showing through
  const logoY = (w0 + w1) / 2;
  const n = (side: number) => new THREE.Vector3(0, Math.sin(C180.lean), side * Math.cos(C180.lean));
  for (const [a, b] of L.walls) {
    if (b - a < 0.6) continue;
    for (const side of [-1, 1]) addDbLogo(g, new THREE.Vector3((a + b) / 2, logoY, side * (hwAt(logoY) + 0.008)), n(side), 0.36, b - a - 0.4, true);
  }
  // The lettering under the windows: centred under the outermost, where it fits there twice as it
  // is, clear of the span's ends and of each other; else once, in the middle
  const textMid = yAt(C800.win[0] - 0.25);
  const letters = { cap: 0.13, minCap: 0.07, tracking: 0.1, mid: textMid, z: hwAt(textMid) + 0.01, m: mat(0xffffff, { roughness: 0.5 }) };
  if (spans.length) {
    const [a, b] = L.span;
    branded(g, (bg) => {
      const geo = letterGeometry(letterFont(), stock.lettering, { capHeight: letters.cap, depth: 0.004, tracking: letters.tracking, maxWidth: Infinity });
      if (!geo) return;
      geo.computeBoundingBox();
      const w = geo.boundingBox!.max.x - geo.boundingBox!.min.x;
      geo.dispose();
      const margin = 0.15;
      const [x0, x1] = [spans[0].x, spans.at(-1)!.x];
      // (each copy's room: as far either side of its window's middle as the span's end, or the middle between them)
      const room = spans.length > 1 ? 2 * Math.min(x0 - a, (x1 - x0) / 2) - 2 * margin : 0;
      if (w <= room) for (const x of [x0, x1]) addFittedLetters(bg, x - room / 2, x + room / 2, letters, L.mirror);
      else addFittedLetters(bg, a + margin, b - margin, letters, L.mirror);
    });
  }

  if (c.cabFront) buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false, bogieIn: bogieInset(c, true), single, roofFrom: c.len / 2 - c800CabRoof(c, true).black, well: { back: c.len / 2 - c800WellTo(c, true), y: yW } });
  if (c.cabRear) buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index), bogieIn: bogieInset(c, false), single, roofFrom: c.len / 2 - c800CabRoof(c, false).black, well: { back: c.len / 2 - c800WellTo(c, false), y: yW } });
  return unitRunningGear(g, c, dark);
}

/** A bogie's centre in from the car's end at its usual place, at most leaving a little of the car between. */
function c800BogieIn(c: CarEnds, front: boolean): number {
  return Math.min((front ? c.cabFront : c.cabRear) ? consist.endBogie : C800.bogieIn, c.len / 2 - 1.6);
}
/** Whether a car is too short for two bogies clear of each other (a wheelbase and the frames' overhang, with a gap): then it runs on a single axle at each end. */
function c800Single(c: CarEnds): boolean {
  return c.len - c800BogieIn(c, true) - c800BogieIn(c, false) < C800.wheelbase + 1.4;
}
/** A bogie's (or single axle's) centre in from the car's end. */
function c800Inset(c: CarEnds, front: boolean): number {
  if (c800Single(c)) return Math.max((front ? c.cabFront : c.cabRear) ? 1.8 : 1.2, c.len * 0.22);
  return c800BogieIn(c, front);
}

/**
 * The nose's profile down its middle: upright at its foot (the body's bottom, level with the wheel
 * arches' tops), bending back to its first point, then through C800.profile's points.
 */
function c800Profile(f: NoseFrame): THREE.Curve<THREE.Vector2> {
  return profileCurve(f.xF, f.bb, f.dir);
}
function profileCurve(xF: number, bb: number, dir: number): THREE.Curve<THREE.Vector2> {
  const pts = C800.profile.map(([s, h]) => new THREE.Vector2(xF - dir * s, yAt(h)));
  const upper = new THREE.SplineCurve(pts);
  const foot = new THREE.Vector2(xF, bb);
  const [J, along] = [pts[0], upper.getTangent(0)];
  const reach = foot.distanceTo(J) / 3;
  return new Joined(new THREE.CubicBezierCurve(foot, new THREE.Vector2(xF, bb + reach), J.clone().addScaledVector(along, -reach), J), upper);
}

/**
 * How far back the nose's middle is at height y above the body's bottom, below it the same as as
 * far above: its curve mirrored on down the skirt.
 */
function mirroredSetback(bb: number): (y: number) => number {
  const pts = profileCurve(0, bb, -1).getPoints(400);
  return (y: number) => {
    const h = bb + Math.abs(y - bb);
    const k = THREE.MathUtils.clamp(pts.findIndex((p) => p.y >= h), 1, pts.length - 1);
    const [a, b] = [pts[k - 1], pts[k]];
    return a.x + ((b.x - a.x) * (h - a.y)) / (b.y - a.y || 1);
  };
}

/** The height (above the rails) a coupled nose is cut off at, down its middle (see C800.cut): set back that far. */
function c800CutY(): number {
  const back = mirroredSetback(yAt(C180.bottom));
  const [y0, y1] = [yAt(C800.cut.from), yAt(C800.front.screen[0])];
  const s = back(y0) + (back(y1) - back(y0)) * C800.cut.toScreen;
  return bisect(y0, y1, (y) => back(y) < s)[1] - yAt(0);
}

/** One curve running on into another, shared out between them by their lengths. */
class Joined extends THREE.Curve<THREE.Vector2> {
  private k: number;
  constructor(
    private a: THREE.Curve<THREE.Vector2>,
    private b: THREE.Curve<THREE.Vector2>,
  ) {
    super();
    this.k = a.getLength() / (a.getLength() + b.getLength());
  }
  getPoint(t: number, target = new THREE.Vector2()): THREE.Vector2 {
    return t < this.k ? this.a.getPoint(t / this.k, target) : this.b.getPoint((t - this.k) / (1 - this.k), target);
  }
}

/**
 * The front: the band down from the roof narrowing to the nose's foot, yellow up to the windscreen,
 * the windscreen filling it (its top corners rounded), black above; the orange line across; at a
 * coupled end, the black cut face.
 */
/**
 * The cab's side window on each side (see C800.sideWin): drawn in side view (along from the tip,
 * height), each point carried across onto the nose's surface where it's there (round its corner),
 * else onto the body's side behind it; in its black border.
 */
function c800SideWindow(c: NoseCtx): void {
  const { xF, dir, surf, tAtY, normal, edgeX, gridMesh } = c;
  const W = C800.sideWin;
  const back = C800.cab.driver - 1.5 * C800.cab.driverW;
  const bottom = (C800.cab.driverPane.y[0] + C800.cab.driverPane.y[1]) / 2;
  // (where the side starts to curve, in side view (along from the tip, height): along its top, and
  // down the nose where the flat flank meets the nose's curve)
  const eaves = SECTION.ySide;
  const edge: [number, number][] = [];
  for (let i = 0; i <= 96; i++) {
    const h = 1.5 + ((eaves - 1.5) * i) / 96;
    edge.push([dir * (xF - edgeX(yAt(h))), h]);
  }
  const r = C800.cab.driverPane.r;
  // (the border's outer edge on it)
  const d = W.border;
  /** How far (s, h) is from a line of points (from its pieces, not only their ends). */
  const distTo = (line: [number, number][], s: number, h: number) => {
    let best = Infinity;
    for (let i = 1; i < line.length; i++) {
      const [[s0, h0], [s1, h1]] = [line[i - 1], line[i]];
      const [ds, dh] = [s1 - s0, h1 - h0];
      const k = Math.min(1, Math.max(0, ((s - s0) * ds + (h - h0) * dh) / (ds * ds + dh * dh || 1)));
      best = Math.min(best, Math.hypot(s0 + k * ds - s, h0 + k * dh - h));
    }
    return best;
  };
  // (the corner where the side's top meets the nose's curve rounded, as far as leaves the window's
  // top back corner its own curve: a circle against the top and the curve, its middle `rho` down;
  // its top as far back as the window's top back corner's curve starts)
  const curveAt = (h: number) => dir * (xF - edgeX(yAt(h)));
  const middleAt = (rho: number) => bisect(curveAt(eaves - rho), curveAt(eaves) + 2, (q) => distTo(edge, q, eaves - rho) < rho)[1];
  const rho = Math.max(d, bisect(0, 0.8, (v) => middleAt(v) <= back - r)[0]);
  const [mS, mH] = [middleAt(rho), eaves - rho];
  const touch = edge.reduce((a, p) => (Math.hypot(p[0] - mS, p[1] - mH) < Math.hypot(a[0] - mS, a[1] - mH) ? p : a));
  const angle = (s: number, h: number) => {
    const a = Math.atan2(h - mH, s - mS);
    return a < 0 ? a + 2 * Math.PI : a;
  };
  const aTouch = angle(...touch);
  const line: [number, number][] = [...edge.filter((p) => p[1] <= touch[1])];
  for (let i = 1; i <= 16; i++) {
    const a = aTouch + ((Math.PI / 2 - aTouch) * i) / 16;
    line.push([mS + rho * Math.cos(a), mH + rho * Math.sin(a)]);
  }
  line.push([mS + 3, eaves]);
  /** Whether (s, h) is inside the side's flat part: behind the nose's curve, under its top, and not in the rounded-off corner. */
  const inside = (s: number, h: number) => {
    if (curveAt(h) > s) return false;
    const a = angle(s, h);
    return !(a >= Math.PI / 2 && a <= aTouch && Math.hypot(s - mS, h - mH) > rho);
  };
  const dist = (s: number, h: number) => distTo(line, s, h);
  const tops = new Map<number, number>();
  /** The height at s of the line `d` off that edge, inside it. */
  const offAt = (dd: number, s: number) => {
    const key = Math.round(s * 1e3) * 1000 + Math.round(dd * 1e3);
    let h = tops.get(key);
    if (h === undefined) {
      h = bisect(1.0, eaves, (y) => inside(Math.round(s * 1e3) / 1e3, y) && dist(Math.round(s * 1e3) / 1e3, y) > dd, 24)[0];
      tops.set(key, h);
    }
    return h;
  };
  // (its bottom back corner rounded up to where its top back corner's curve starts)
  const rB = eaves - d - r - bottom;
  /**
   * The window grown by `grow` all round: its front, and its bottom and top at s along from the tip.
   * Its top back corner and its point rounded as the driver's door's window's corners (the window
   * shrunk by the radius from its top edge, back and bottom, then grown by it again); its top front
   * corner by the rounded line it keeps off; its bottom back corner by rB.
   */
  const shape = (grow: number) => {
    const R = r + grow;
    const RB = rB + grow;
    const [lo, bk, dd] = [bottom - grow, back + grow, d - grow];
    /** The shrunk window's top at s, or null where it isn't. */
    const shrunk = (s: number) => {
      if (s > bk - R) return null;
      const t = offAt(dd + R, s);
      return t >= lo + R ? t : null;
    };
    const front = bisect(bk - R, 0, (s) => shrunk(s) !== null)[0] - R;
    /** The highest a circle of radius R round a point of the shrunk window reaches at s, and how far below its centre the lowest one reaches. */
    const span = (s: number): [number, number] => {
      let top = -Infinity;
      let reach = 0;
      for (let k = 0; k <= 16; k++) {
        const q = s - R + (2 * R * k) / 16;
        const t = shrunk(q);
        if (t === null) continue;
        const h = Math.sqrt(Math.max(0, R * R - (s - q) ** 2));
        top = Math.max(top, t + h);
        reach = Math.max(reach, h);
      }
      if (top === -Infinity) return [lo, lo];
      const below = s > back - rB ? bottom + rB - Math.sqrt(Math.max(0, RB * RB - (s - (back - rB)) ** 2)) : -Infinity;
      const low = Math.max(s >= bk - R ? lo : lo + R - reach, below);
      return [low, Math.max(low, top)];
    };
    return { front, back: bk, span };
  };
  /** The point at s from the tip and height h on side e, standing out by `out`: on the nose's surface, or behind its edge on the body's side. */
  const at = (s: number, h: number, e: number, out: number) => {
    const y = yAt(h);
    const x = xF - dir * s;
    if (dir * (x - edgeX(y)) <= 0) return new THREE.Vector3(x, y, e * (hwAt(y) + out));
    // (round the nose's corner: the u across whose point at this height is this far back)
    const u = bisect(0, 1, (v) => dir * (surf(tAtY(v, y), v).x - x) > 0, 30)[1];
    const t = tAtY(e * u, y);
    return surf(t, e * u).addScaledVector(normal(t, e * u), out);
  };
  const black = mat(0x111214, { roughness: 0.5, ...bias(3) });
  // (the same glass as the passenger windows')
  const glass = mat(BAND_GLASS, { roughness: 0.15, metalness: 0.2, ...bias(4) });
  for (const e of [-1, 1])
    for (const [grow, out, m] of [[W.border, 0.008, black], [0, 0.012, glass]] as const) {
      const S = shape(grow);
      const win = gridMesh(12, 48, (i, j) => {
        const sj = S.back + (S.front - S.back) * j;
        const [lo, hi] = S.span(sj);
        return at(sj, lo + (hi - lo) * i, e, out);
      }, m);
      win.castShadow = false;
    }
}

function c800Front(c: NoseCtx): void {
  const { tAtY, patch, bb, cut, gridMesh, frontOnly, tAtYRaw } = c;
  const F = C800.front;
  const [sBot, sTop] = F.screen.map(yAt);
  // (its border, beside it and below it: as wide as the gap between its top and the orange line)
  const B = yAt(C800.line[0]) - sTop;
  /** Where an edge `inset` inside the band's is at |u| (the body's bottom if inside it there): the band widens against the nose going up. */
  const edgeY = (u: number, inset: number) => {
    const a = Math.abs(u);
    if (bandZ(bb) - inset >= a * hwAt(bb)) return bb;
    return bisect(bb, yAt(C180.top), (y) => bandZ(y) - inset < a * hwAt(y))[1];
  };
  const yBand = (u: number) => edgeY(u, 0);
  const Ug = (bandZ(sTop) - B) / hwAt(sTop);
  /** Patches side by side across [-u1, u1], split at ±u0 (where an edge turns a corner: so a column lies on it, and it stays sharp). */
  const across = (u0: number, u1: number, t0: (u: number) => number, t1: (u: number) => number, out: number, m: THREE.Material) => {
    const cuts = u0 > 0 && u0 < u1 ? [-u1, -u0, u0, u1] : [-u1, u1];
    for (let i = 1; i < cuts.length; i++) patch(t0, t1, cuts[i - 1], cuts[i], out, m);
  };
  // (its bottom corners where its sides, up the band's edge, rise above its bottom)
  const Uc = (bandZ(sBot) - B) / hwAt(sBot);
  across(Uc, Ug, (u) => tAtY(u, Math.max(sBot, edgeY(u, B))), (u) => tAtY(u, sTop), 0.008, mat(BAND_GLASS, { roughness: 0.15, metalness: 0.2 }));
  const yellow = mat(C800.yellow, { roughness: 0.45 });
  const black = mat(C800.black, { roughness: 0.7 });
  // (yellow up to the border under it; black from there up, all across the band: under the glass, its border)
  const border = sBot - B;
  const Ub = bandZ(border) / hwAt(border);
  patch((u) => tAtY(u, yBand(u)), (u) => tAtY(u, border), -Ub, Ub, 0.006, yellow);
  // (but round the top lamp, the surface's own piece: see c800Surface)
  const { uL, sTop: s1, yCap } = lampPiece(c);
  // (split at the yellow's top corners, where the black's bottom edge turns up the band's)
  for (const [u0, u1] of [[-1, -Ub], [-Ub, -uL], [uL, Ub], [Ub, 1]]) patch((u) => tAtY(u, Math.max(yBand(u), border)), () => 1, u0, u1, 0.006, black);
  patch((u) => tAtY(u, Math.max(yBand(u), border)), (u) => tAtY(u, s1), -uL, uL, 0.006, black);
  patch((u) => tAtY(u, yCap), () => 1, -uL, uL, 0.006, black);
  // The orange line across, and along the flanks back to the body
  const orange = mat(C800.orange, { roughness: 0.45 });
  const [l0, l1] = C800.line.map(yAt);
  patch((u) => tAtY(u, l0), (u) => tAtY(u, l1), -1, 1, 0.009, orange);
  for (const e of [-1, 1])
    gridMesh(2, 24, (i, j) => {
      const y = l0 + (l1 - l0) * i;
      const xb = c.xR - c.dir * c.pr;
      return new THREE.Vector3(xb + (c.edgeX(y) - xb) * j, y, e * (hwAt(y) + 0.004));
    }, orange);
  c800SideWindow(c);
  if (cut) {
    // The cut face: black, on the plane, out to where the uncut nose curves back behind it
    // (rows closer towards its top, where its sides close in fast: its outline that close to the
    // surface's cut edge, leaving no slit between)
    const face = gridMesh(64, 24, (a, b) => {
      const h = bb + (cut.y - bb) * (1 - (1 - a) ** 2);
      const ue = cut.edgeU(h);
      const u = -ue + 2 * ue * b;
      return new THREE.Vector3(cut.x, h, cut.raw(tAtYRaw(u, h), u).z);
    }, cut.face);
    frontOnly(face);
  }
}

/** The lamps: beside the band on each side a small headlight and below it a larger one (red too); above the windscreen one more in a rounded housing. */
/**
 * The black panels the headlights beside the band are set into, each lamp upright in a round
 * opening: from the yellow's edge out, parallel to it,
 * past the lamps by the margin; from the yellow's top down, level, to where its edge meets the
 * plane a coupled nose is cut off on.
 */
/**
 * One side's lamps' panel (e: which side), as c800LampPanels has it: its outline and its lamps'
 * openings (u, height), the lamps themselves, and a rectangle (u, height) round it all.
 */
function sidePanel(c: NoseCtx, e: number) {
  const { o, surfRaw, tAtY, dir, bb } = c;
  const { upper, lower, rim: R, margin: M } = C800.lamps;
  const border = yAt(C800.front.screen[0]) - (yAt(C800.line[0]) - yAt(C800.front.screen[1]));
  // (where the cut would be: across the nose's middle at the cut's height)
  const cutX = surfRaw(tAtY(0, yAt(c800CutY())), 0).x;
  const at = (z: number, y: number) => {
    const u = z / hwAt(y);
    return surfRaw(tAtY(u, y), u);
  };
  const ahead = (y: number) => (at(bandZ(y), y).x - cutX) * dir > 0;
  const y0 = ahead(border) ? border : ahead(bb) ? bisect(bb, border, ahead)[1] : bb;
  const N = 24;
  // (the lamps, seen from ahead: the lower just above the panel's bottom, in from the yellow's edge;
  // the upper just under its top, out from the lower at 45°)
  const [rl, ru] = [lower + R, upper + R];
  const yl = y0 + M + rl;
  const zl = bandZ(yl + rl) + M + rl;
  const yu = border - M - ru;
  const zu = zl + (yu - yl);
  // (the panel as wide as takes in both, its outer edge parallel to the yellow's)
  const d = Math.max(zl + rl - bandZ(yl - rl), zu + ru - bandZ(yu - ru)) + M;
  const lamps = ([[yu, zu, upper, lampMaterial('white', o.frontOfTrain)], [yl, zl, lower, dualLampMaterial(o.frontOfTrain, o.rearOfTrain)]] as const).map(([y, z, lens, m]) => {
    const r = lens + R;
    const rim = Array.from({ length: N }, (_, k) => {
      const a = (2 * Math.PI * k) / N;
      return [e * (z + r * Math.cos(a)), y + r * Math.sin(a)] as [number, number];
    });
    return { y, z: e * z, lens, m, rim, edge: rim.map(([zz, yy]) => at(zz, yy)) };
  });
  const ys = Array.from({ length: 13 }, (_, i) => y0 + ((border - y0) * i) / 12);
  const outline: [number, number][] = [...ys.map((y): [number, number] => [(e * bandZ(y)) / hwAt(y), y]), ...[...ys].reverse().map((y): [number, number] => [(e * (bandZ(y) + d)) / hwAt(y), y])];
  // (the outline anticlockwise and the openings clockwise, whichever side)
  const wound = (pts: [number, number][], cw: boolean) => (THREE.ShapeUtils.isClockWise(pts.map(([u, y]) => new THREE.Vector2(u, y))) === cw ? pts : [...pts].reverse());
  const holes = lamps.map((l) => wound(l.rim.map(([z, y]): [number, number] => [z / hwAt(y), y]), true));
  const us = outline.map(([u]) => u);
  return { outline: wound(outline, false), holes, lamps, rect: { u0: Math.min(...us), u1: Math.max(...us), y0, y1: border } };
}

function c800LampPanels(c: NoseCtx): void {
  const { g, dir } = c;
  const black = mat(C800.black, { roughness: 0.6, side: THREE.DoubleSide });
  for (const e of [-1, 1]) {
    const { outline, holes, lamps } = sidePanel(c, e);
    nosePiece(c, outline, holes, 0.005, black);
    for (const l of lamps) {
      // (its walls straight back from the opening to an upright face, as far back as the opening's
      // edge goes; on it the lamp, looking ahead)
      const edge = l.edge;
      const xP = dir * Math.min(...edge.map((q) => dir * q.x));
      const back = edge.map((q) => new THREE.Vector3(xP, q.y, q.z));
      const pos: number[] = [];
      edge.forEach((a, i) => {
        const k = (i + 1) % edge.length;
        for (const q of [a, edge[k], back[k], a, back[k], back[i]]) pos.push(q.x, q.y, q.z);
      });
      for (const [a, b, f] of THREE.ShapeUtils.triangulateShape(back.map((q) => new THREE.Vector2(q.z, q.y)), [])) for (const q of [back[a], back[b], back[f]]) pos.push(q.x, q.y, q.z);
      const walls = new THREE.BufferGeometry();
      walls.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      walls.computeVertexNormals();
      const wm = mesh(walls, black);
      wm.castShadow = false;
      g.add(wm);
      // (its front a little proud of the face: see lampOn)
      lampOn(g, new THREE.Vector3(xP - dir * 0.045, l.y, l.z), new THREE.Vector3(dir, 0, 0), l.lens, l.m);
    }
  }
}

function c800Lamps(c: NoseCtx): void {
  const { g, o, dir } = c;
  // (the headlights beside the band, set in its black panels)
  c800LampPanels(c);
  // (the top one, set into the nose: see topLamp)
  const L = topLamp(c);
  const black = mat(C800.black, { roughness: 0.6, side: THREE.DoubleSide });
  // (its rim, round the opening)
  const ring = new THREE.Shape(L.outer);
  ring.holes.push(new THREE.Path(L.inner));
  const flat = new TessellateModifier(0.015, 10).modify(new THREE.ShapeGeometry(ring, 8).toNonIndexed());
  const p = flat.getAttribute('position') as THREE.BufferAttribute;
  // (each corner carried onto the nose once, for all the triangles sharing it)
  const onto = new Map<string, THREE.Vector3>();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i)} ${p.getY(i)}`;
    let q = onto.get(key);
    if (!q) onto.set(key, (q = L.onNose(p.getX(i), p.getY(i), 0.012)));
    p.setXYZ(i, q.x, q.y, q.z);
  }
  flat.computeVertexNormals();
  g.add(mesh(flat, mat(C800.silver, { roughness: 0.3, metalness: 0.6, side: THREE.DoubleSide })));
  // (the opening's walls, straight back from the rim's inner edge to the upright face, and the face)
  const edge = L.inner.map((q) => L.onNose(q.x, q.y, 0.012));
  const back = edge.map((q) => new THREE.Vector3(L.xP, q.y, q.z));
  const pos: number[] = [];
  edge.forEach((a, i) => {
    const k = (i + 1) % edge.length;
    for (const q of [a, edge[k], back[k], a, back[k], back[i]]) pos.push(q.x, q.y, q.z);
  });
  for (const [a, b, d] of THREE.ShapeUtils.triangulateShape(back.map((q) => new THREE.Vector2(q.z, q.y)), [])) for (const q of [back[a], back[b], back[d]]) pos.push(q.x, q.y, q.z);
  const walls = new THREE.BufferGeometry();
  walls.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  walls.computeVertexNormals();
  const wm = mesh(walls, black);
  wm.castShadow = false;
  g.add(wm);
  // (the headlight on the face, looking straight ahead)
  const [y0, y1] = [Math.min(...back.map((q) => q.y)), Math.max(...back.map((q) => q.y))];
  lampOn(g, new THREE.Vector3(L.xP, (y0 + y1) / 2, 0), new THREE.Vector3(dir, 0, 0), C800.lamps.top.lamp, lampMaterial('white', o.frontOfTrain));
}

/**
 * The lamp above the windscreen, set into the nose's middle: an opening in a silver rim, bent onto
 * the surface. The rim's bottom edge lies over the orange line, as wide along the surface as the
 * line, hiding it; the opening from the line's top up as far as it's wide. The opening's bottom
 * level, as the line is; its top, and the rim's, across on an upright plane, easing from one to the
 * other up it. In it, an upright black face on that plane, walls forward from it to the rim.
 * Outlines are drawn flat (x across, v up the nose's middle from the line's bottom) and carried
 * onto it with onNose.
 */
function topLamp(c: NoseCtx) {
  const { surf, normal, tAtY, dir } = c;
  const T = C800.lamps.top;
  const [l0, l1] = C800.line.map(yAt);
  // (distances up the nose's middle from the line's bottom, and the heights there)
  const N = 200;
  const [ta, tb] = [tAtY(0, l0), tAtY(0, yAt(C180.top))];
  const along = [0];
  const ts = Array.from({ length: N + 1 }, (_, i) => ta + ((tb - ta) * i) / N);
  for (let i = 1; i <= N; i++) along.push(along[i - 1] + surf(ts[i], 0).distanceTo(surf(ts[i - 1], 0)));
  const tAlong = (v: number) => {
    const k = THREE.MathUtils.clamp(along.findIndex((a) => a >= v), 1, N);
    return ts[k - 1] + ((ts[k] - ts[k - 1]) * (v - along[k - 1])) / (along[k] - along[k - 1] || 1);
  };
  const vAt = (y: number) => along[Math.max(0, ts.findIndex((t) => surf(t, 0).y >= y))];
  const rim = vAt(l1);
  const [v0, v1] = [rim, vAt(l1 + T.w)];
  /** The point on the nose for (x, v), `out` off it. */
  const onNose = (x: number, v: number, out: number) => {
    const mid = surf(tAlong(v), 0);
    const k = THREE.MathUtils.clamp((v - v0) / (v1 - v0), 0, 1);
    // (level: as high as the middle; upright: as far forward as the middle, across where the nose
    // curves back lower down)
    const u0 = x / hwAt(mid.y);
    // (0.6 m halved 20 times: to under a micrometre)
    const yUp = bisect(mid.y - 0.6, mid.y, (yy) => (surf(tAtY(u0, yy), u0).x - mid.x) * dir > 0, 20)[0];
    const y = mid.y + (yUp - mid.y) * k;
    const u = x / hwAt(y);
    const tt = tAtY(u, y);
    return surf(tt, u).addScaledVector(normal(tt, u), out);
  };
  const inner = topRounded(T.w, v0, v1, T.r);
  const outer = topRounded(T.w + 2 * rim, 0, v1 + rim, T.r + rim);
  const top = surf(tAlong(v1 + rim), 0);
  return { onNose, inner, outer, xP: surf(tAlong(v1), 0).x, yCap: top.y + 0.04, zL: T.w / 2 + rim + 0.04 };
}

/** A rectangle's outline w wide (about x = 0) from v0 up to v1, anticlockwise, its top corners rounded by r and its bottom ones square. */
function topRounded(w: number, v0: number, v1: number, r: number): THREE.Vector2[] {
  const x = w / 2;
  const arc = (cx: number, cy: number, a0: number) => Array.from({ length: 9 }, (_, i) => new THREE.Vector2(cx + r * Math.cos(a0 + (Math.PI / 2) * (i / 8)), cy + r * Math.sin(a0 + (Math.PI / 2) * (i / 8))));
  return [new THREE.Vector2(-x, v0), new THREE.Vector2(x, v0), ...arc(x - r, v1 - r, 0), ...arc(-x + r, v1 - r, Math.PI / 2)];
}

/**
 * The nose's surface, in place of the kit's one piece: round the lamp above the windscreen (from the
 * windscreen's top to above the lamp, a little either side of it) a piece in the black it's covered
 * with there, with the lamp's opening left open.
 */
function c800Surface(c: NoseCtx): { roofCut: (z: number) => number } {
  const { patch, tAtY, body } = c;
  const { uL, sTop, yCap } = lampPiece(c);
  const panels = [-1, 1].map((e) => sidePanel(c, e));
  // (left out of the body's patches: round the top lamp, and round each side's lamps' panel; across u, y0 to y1)
  const out = [{ u0: -uL, u1: uL, y0: sTop, y1: yCap }, ...panels.map((p) => p.rect)];
  const us = [...new Set([-1, 1, ...out.flatMap((r) => [r.u0, r.u1])])].sort((a, b) => a - b);
  for (let i = 1; i < us.length; i++) {
    const [a, b] = [us[i - 1], us[i]];
    const r = out.find((q) => q.u0 <= a + 1e-9 && b <= q.u1 + 1e-9);
    if (!r) patch(() => 0, () => 1, a, b, 0, body);
    else {
      patch(() => 0, (u) => tAtY(u, r.y0), a, b, 0, body);
      patch((u) => tAtY(u, r.y1), () => 1, a, b, 0, body);
    }
  }
  // (the panels' rectangles in the body's colour, the lamps' openings left open)
  for (const p of panels) {
    const { u0, u1, y0, y1 } = p.rect;
    nosePiece(c, [[u0, y0], [u1, y0], [u1, y1], [u0, y1]], p.holes, 0, mat(C800.green, { roughness: 0.4, side: THREE.DoubleSide }));
  }
  const L = topLamp(c);
  const hole = L.inner.map((q): [number, number] => {
    const p = L.onNose(q.x, q.y, 0);
    return [p.z / hwAt(p.y), p.y];
  });
  nosePiece(c, [[-uL, sTop], [uL, sTop], [uL, yCap], [-uL, yCap]], [hole], 0.006, mat(C800.black, { roughness: 0.7, side: THREE.DoubleSide }));
  return { roofCut: () => 0 };
}
/** The piece of the nose round the top lamp (see c800Surface): its half-width (u), bottom and top. */
function lampPiece(c: NoseCtx): { uL: number; sTop: number; yCap: number } {
  const L = topLamp(c);
  return { uL: L.zL / hwAt(L.yCap), sTop: yAt(C800.front.screen[1]), yCap: L.yCap };
}

/** The logo below the windscreen: black, on the yellow. */
function c800Logo(c: NoseCtx): void {
  const [y, h] = C800.logo;
  noseDbLogo(c, yAt(y), 0.008, h, 2 * bandZ(yAt(y)) - 0.2, true, true, 0x101010);
}

/** The roof's black band carried on over the nose's flanks, where the body's roof meets the nose: on the roof's arch as wide as the band, from the roof's box forward to the nose's edge at each height. */
function c800RoofBand(c: NoseCtx): void {
  const { xR, xF, dir, pr, edgeX, gridMesh, o } = c;
  const R = C180.roofR + 0.004;
  const a0 = Math.asin(Math.min(1, C800.roofBand / C180.roofR));
  // (from where the car's black roof begins, if that's ahead of the flanks' start, else from there: see c800CabRoof)
  const xFrom = xF - dir * (o.roofFrom ?? consist.endBogie);
  const xBack = dir * Math.max(dir * (xR - dir * pr), dir * xFrom);
  gridMesh(32, 8, (i, j) => {
    const a = -a0 + 2 * a0 * i;
    const [z, y] = [R * Math.sin(a), yAt(SECTION.yO) + R * Math.cos(a)];
    // (forward a little past the nose's edge at that height, over the seam, a little short of its tip at the top)
    // (none where the black's cut back past the edge: see c800CabRoof)
    const xEdge = dir * Math.max(dir * (edgeX(Math.min(y, yAt(C180.top) - 0.005)) + dir * 0.04), dir * xBack);
    return new THREE.Vector3(xBack + (xEdge - xBack) * j, y, z);
  }, mat(C800.black, { roughness: 0.7 }));
}

/**
 * The skirt: green, hanging from the nose's bottom edge, curving in under it as the sides do below their widest;
 * along the flanks shallower, curving down from nothing just ahead of the bogie to its full depth
 * some way behind the tip. At a coupled end what's ahead of the cut lies on it.
 */
function c800Skirt(c: NoseCtx): void {
  const { g, bb, dir, xF, cut } = c;
  const H = bb - yAt(C800.skirtBottom);
  const flankX = skirtFlankX(c);
  // (round the uncut nose, cut below with the rest: see at)
  const { top } = skirtOutline({ ...c, surf: c.surfRaw }, flankX, H, 0);
  // (inwards at each point of the outline: towards the middle and back from the front)
  const inward = top.map((t, i) => {
    const a = top[Math.max(0, i - 1)];
    const b = top[Math.min(top.length - 1, i + 1)];
    const nrm = new THREE.Vector3(b.z - a.z, 0, -(b.x - a.x)).normalize();
    if (nrm.dot(new THREE.Vector3(xF - dir * 3 - t.x, 0, -t.z)) < 0) nrm.negate();
    return nrm;
  });
  /** Its depth at x: full ahead of skirtFull, nothing at the flank's end, easing between. */
  const sEnd = dir * (xF - flankX);
  // (on a car so short its bogie's near the tip, full only over the first half of what flank there is: still easing to nothing)
  const sFull = Math.min(C800.skirtFull, sEnd / 2);
  const depth = (x: number) => {
    const s = dir * (xF - x);
    return H * (1 - THREE.MathUtils.smoothstep(s, sFull, sEnd));
  };
  const back = mirroredSetback(bb);
  /** The skirt's point below the outline's i-th, f of the way down it, standing `out` off it. */
  const at = (i: number, f: number, out = 0, sliced = true) => {
    const t = top[i];
    const y = bb + 0.02 - (depth(t.x) + 0.02) * f;
    // (curving in: where it faces ahead, as the nose's middle above, mirrored; where it faces aside,
    // as the sides do below their widest, their curve carried on down; between, as it faces)
    const ahead = Math.max(0, -dir * inward[i].x) ** 2;
    const q = t.clone().addScaledVector(inward[i], skirtIn(y) + (back(y) - skirtIn(y)) * ahead - out);
    q.y = y;
    // (what's cut, 1 cm behind the cut's face: see below)
    if (sliced && cut && (q.x - cut.x) * dir > 0) q.x = cut.x - dir * 0.01;
    return q;
  };
  const ROWS = 12;
  const sliced = (x: number) => !!cut && Math.abs(x - (cut.x - dir * 0.01)) < 1e-6;
  /** A grid over the skirt, rows down it, each row's points p(k, j). */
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
        // (each triangle kept unless wholly cut off: lying just behind the cut's face, it would fight it)
        for (const tri of [[a, a + 1, a + cols + 1], [a + 1, a + cols + 2, a + cols + 1]]) if (!tri.every((v) => sliced(pos[3 * v]))) idx.push(...tri);
      }
    }
    const mm = meshFrom(pos, idx, m);
    mm.receiveShadow = false;
    g.add(mm);
  };
  grid(top.length - 1, (f, j) => at(j, f), mat(C800.green, { roughness: 0.4, side: THREE.DoubleSide }));
  // Its underside, closing the nose off below: across from each point of the skirt's bottom edge to its
  // mirror on the other side (the outline runs round symmetrically), from the flank's end round to the front
  {
    const n = top.length - 1;
    const ps: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= n / 2; i++) {
      for (const j of [i, n - i]) {
        const q = at(j, 1);
        ps.push(q.x, q.y + 0.004, q.z);
      }
      if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i + 1, 2 * i - 2, 2 * i + 1, 2 * i);
    }
    const u = meshFrom(ps, idx, mat(C800.green, { roughness: 0.4, side: THREE.DoubleSide }));
    u.receiveShadow = false;
    g.add(u);
  }
  // (the yellow band on down it, as wide as the band at each height: across the front, where the
  // outline's points run steadily across, found between the two either side)
  const front = top.map((_, i) => i).filter((i) => i > 0 && i < top.length - 1);
  const across = (f: number, z: number) => {
    const k = front.findIndex((i) => top[i].z >= z);
    const [i0, i1] = k <= 0 ? [front[0], front[1]] : [front[k - 1], front[k]];
    const [a, b] = [at(i0, f, 0.004), at(i1, f, 0.004)];
    return a.lerp(b, THREE.MathUtils.clamp((z - a.z) / (b.z - a.z || 1), 0, 1));
  };
  const COLS = 16;
  grid(COLS, (f, j) => {
    const y = bb + 0.02 - (H + 0.02) * f;
    const Z = bandZ(y);
    return across(f, -Z + (2 * Z * j) / COLS);
  }, mat(C800.yellow, { roughness: 0.45, side: THREE.DoubleSide }));
  if (cut) {
    // The cut's face, as the nose's above it: on the plane, across between where the skirt crosses it
    const edges = (f: number): [number, number] => {
      const pts = top.map((_, i) => at(i, f, 0, false));
      const ahead = pts.map((q) => (q.x - cut.x) * dir > 0);
      const first = ahead.indexOf(true);
      if (first < 0) return [0, 0];
      const last = ahead.lastIndexOf(true);
      const cross = (a: THREE.Vector3, b: THREE.Vector3) => a.z + ((b.z - a.z) * (cut.x - a.x)) / (b.x - a.x || 1);
      return [first ? cross(pts[first - 1], pts[first]) : pts[first].z, last < pts.length - 1 ? cross(pts[last + 1], pts[last]) : pts[last].z];
    };
    grid(COLS, (f, j) => {
      const y = bb + 0.02 - (H + 0.02) * f;
      // (across the way that faces it ahead)
      const [z0, z1] = dir > 0 ? edges(f) : edges(f).reverse();
      return new THREE.Vector3(cut.x, y, z0 + ((z1 - z0) * j) / COLS);
    }, cut.face);
  }
}

/** How far in the skirt is at height y from the body's bottom edge: the sides' curve below their widest carried on down. */
const skirtIn = (y: number) => Math.max(0, hwAt(yAt(C180.bottom)) - hwAt(y));

/** A coupled nose's coupler: from its cut face out to the other unit's; none behind the nose's cover at the train's ends. */
function c800Coupler(c: NoseCtx): void {
  const { g, xF, dir, dark, cut, couplerY } = c;
  if (!cut) return;
  c.coupler = { back: (xF - cut.x) * dir, y: couplerY };
  // (out to its head, which meets the other's where the units meet: the cars' lengths are over their couplers)
  const meet = C800.unitGap / 2;
  const head = 0.12;
  const reach = (xF - cut.x) * dir + meet - head;
  g.add(box(reach, 0.28, 0.32, dark, cut.x + (dir * reach) / 2, couplerY, 0));
  g.add(box(head, 0.38, 0.42, dark, xF + dir * (meet - head / 2), couplerY, 0));
}

const C800_NOSE: NoseType = {
  body: () => C800.green,
  roughness: 0.4,
  halfWidth: (y) => hwAt(y),
  lift: (_f, yy) => yy,
  profile: c800Profile,
  roof: () => 1,
  openFlanks: true,
  // (rounded back in plan in proportion to its width at each height)
  planDepth: (y) => (C800.planRound * hwAt(y)) / HW,
  cut: { y: c800CutY(), tipY: C180.bottom },
  setIn: c800Surface,
  front: c800Front,
  logo: c800Logo,
  lamps: c800Lamps,
  couplerY: (c) => (c.cut ? (yAt(C800.skirtBottom) + c.cut.y) / 2 : c.bb - 0.2),
  coupler: c800Coupler,
  extras: (c) => {
    c800RoofBand(c);
    // (the plough behind the skirt's bottom, below it, no wider than the skirt's front there)
    addSnowplough(c.g, c.xF - c.dir * (mirroredSetback(c.bb)(yAt(C800.skirtBottom)) + 0.1), c.dir, yAt(C800.skirtBottom) + 0.2, 2 * bandZ(yAt(C180.bottom)) + 0.9, mat(C800.black, { roughness: 0.6 }));
  },
  skirt: c800Skirt,
};

export const CLASS_800: UnitType = {
  // (the cab's side window's middle, whether or not there's a driver's door: its glass from its upright back edge
  // forward to 2.92 m behind the tip, where its bottom meets the nose's curve, as built)
  driverWindow: () => (C800.cab.driver - 1.5 * C800.cab.driverW + 2.92) / 2,
  powerSupply: 'overhead',
  nose: C800_NOSE,
  spec: C800_SPEC,
  // (up to nine cars one unit; beyond, two, the longer in front)
  form: unitRun((n) => (n <= 9 ? [n] : [Math.ceil(n / 2), Math.floor(n / 2)])),
  // (one on each cab car at its joint end: the front one folded, the rear raised)
  // (a one-car unit's at both ends, as a longer unit's first car's and last car's: see c800SinglePanto)
  pantos: (i, m) => [i === m - 1 ? 'raised' : null, i === 0 ? 'folded' : null],
  build: make800Car,
  ownBogies: true,
  unitGap: C800.unitGap,
  // (the cut noses: taken as full width from their cut faces back)
  coupledPlan: () => [[mirroredSetback(yAt(C180.bottom))(yAt(c800CutY())), HW]],
  endWheelbase: C800.wheelbase,
  inset: c800Inset,
  single: c800Single,
  plainAxles: true,
  halfWidth: hwAt,
  gangway: gangway(),
  doors: (c) => {
    const L = c800Layout(c);
    const xs = L.doors.filter((d) => !d.driver).map((d) => d.x);
    return L.mirror ? [...xs, ...xs.map((x) => -x)].sort((a, b) => a - b) : xs;
  },
  // (a one-door car's far side mirrored: see c800Layout)
  doorsOn: (c, side) => {
    const L = c800Layout(c);
    return L.doors.filter((d) => !d.driver).map((d) => (L.mirror && side < 0 ? -d.x : d.x)).sort((a, b) => a - b);
  },
};
