import * as THREE from 'three';
import { letterFont } from '../../wallLetters';
import { box, flatOn, mat, mesh } from '../../util';
import { RAIL_TOP } from '../../railway';
import { stock } from '../../stock';
import type { Car, DoorCar, Panto, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { BRB } from '../liveries';
import { curveRoofEnd, roundedRect, SKIRT } from '../kit/parts';
import { addFittedLetters } from '../kit/lettering';
import { addUnitPantograph, FOLDED_PANTO_REACH } from '../kit/pantograph';
import { EMU_SPECS, endWheelbase, flirtUnits, UNIT_WHEEL_R, unitBody, unitDoors, unitRun, unitRunningGear, unitSaloon } from '../kit/units';
import { bufferBlocks, buildNose, driverDoorWindow, grabHandles, type NoseCtx, noseEmblem, type NoseType, plainSkirt, roundLamps, seamedDoor, skirtStrip } from '../kit/nose';

/** The driver's door: its width (one passenger door leaf's) and its centre back from the nose tip. */
const FLIRT_DRIVER_DOOR = { w: 0.65, centre: 2.56 };
/** The FLIRT's blue band (above the body bottom): from just below to just above the windows. */
const FLIRT_BAND = { bottom: 0.5, top: 1.85 };
/** Where the blue begins across the FLIRT's nose front, above the body bottom (higher than the band, leaving grey for the lights). */
const FLIRT_NOSE_BLUE = 0.8;
/** Bottom of the FLIRT's passenger doors, above the rails (in the low-floor part, below the body bottom). */
const FLIRT_DOOR_BOTTOM = 0.7;
/** FLIRT passenger doors: width, and each leaf's window (width, centre from the door's middle, bottom and top above the rails). */
const FLIRT_DOOR = { w: 1.45, paneW: 0.38, paneX: 0.4, pane: [1.6, 2.85] };
/**
 * FLIRT side windows: width, pillar between, the gaps to the doors and to the body's end at a gangway, and heights above the
 * rails: low-floor, raised-floor (between a cab and its door) and the driver's door's window.
 */
const FLIRT_WIN = { w: 1.4, pillar: 0.46, doorGap: 0.43, jointEnd: 0.64, low: [1.5, 2.6], high: [1.85, 2.85], driver: [2.3, 3.05] };
/** The FLIRT's low-floor middle: its side skirt comes down to this height above the rails between the bogies. */
const FLIRT_SKIRT = RAIL_TOP + 0.6;
/** Bottom of the FLIRT's black nose skirt, above the rails. */
const FLIRT_NOSE_SKIRT = 0.5;
/** How far the FLIRT's black nose panel reaches above the coupler (which is level with the body bottom). */
const FLIRT_BLACK_ABOVE = 0.43;
/** Top of the blue line along the bottom of the FLIRT's low-floor skirt, above the rails. */
const FLIRT_SKIRT_LINE = 0.86;
/** Height above the rails of the FLIRT skirt's flat shelf over a shared bogie's centre. */
const FLIRT_SKIRT_SHELF = 0.9;
const FLIRT_NOSE: NoseType = {
  body: () => BRB.grey,
  roughness: 0.5,
  flankStripes: (c) => c.flankStripe(c.bb + FLIRT_BAND.bottom, c.bb + FLIRT_BAND.top, BRB.blue),
  front: flirtFront,
  cab: flirtCab,
  // The framed emblem on the blue below the windscreen, filling 80% of its height
  logo: (c) => noseEmblem(c, c.bb + (FLIRT_NOSE_BLUE + (flirtPanelY() - c.bb)) / 2, 0.01, 0.8 * (flirtPanelY() - c.bb - FLIRT_NOSE_BLUE)),
  // In the grey below the blue, centred between the black panel's top and the blue
  lamps: (c) => roundLamps(c, 0.7, () => (c.bb + FLIRT_BLACK_ABOVE + c.bb + FLIRT_NOSE_BLUE) / 2),
  // Centred on the top of the wheel arch
  couplerY: (c) => c.bb,
  plough: { top: (c) => c.bb - 0.05 },
  extras: (c) => bufferBlocks(c, 1.0, c.couplerY, 0.42, 0.34),
  skirt: flirtSkirt,
};

/**
 * One door per car, centred on a middle car, and the same distance from the gangway
 * on a cab car (half a middle car's body); a railcar's in its middle.
 */
function flirtDoors(c: DoorCar): number[] {
  if (c.cabFront && c.cabRear) return [0];
  const [pa, pb] = unitSaloon(c);
  const half = (c.len - (c.cabFront || c.cabRear ? consist.cabExtra : 0) - consist.dim.jointGap) / 2;
  return [c.cabFront ? pa + half : c.cabRear ? pb - half : (pa + pb) / 2];
}

/**
 * A BRB FLIRT 3 car: light grey with a blue band from just below to just above the
 * windows, one central pair of yellow doors, and a flat roof, except over the front half
 * of a cab car, where the roof curves over in blue down to the nose.
 */
function makeFlirtCar(c: UnitCar, index: number): Car {
  const D = consist.dim;
  const g = new THREE.Group();
  const W = D.width;
  const onSide = flatOn(g, W / 2);
  const grey = mat(BRB.grey, { roughness: 0.5 });
  const blue = mat(BRB.blue, { roughness: 0.45 });
  const roofBlack = mat(0x1d1f21, { roughness: 0.7 });
  const dark = mat(0x34383c, { roughness: 0.7 });
  const glass = mat(0x1a2128, { roughness: 0.15, metalness: 0.3, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const [xa, xb] = unitBody(c);
  const mid = (xa + xb) / 2;
  const bb = D.bodyBottom;
  const top = D.eaves; // the flat roof: level with the bottom of the curved part
  const bandMat = mat(BRB.blue, { roughness: 0.45, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });

  // Roof: curved (blue) over the half of the body towards each cab, flat elsewhere; a
  // railcar has the curve only over each cab's stretch, short of its pantographs
  const railcar = c.cabFront && c.cabRear;
  const curveLen = consist.cabBody;
  const curved: [number, number][] = [];
  const flat: [number, number][] = [];
  /** Where each end's pantograph is measured from (1 m in): a joint, or a railcar's curve end. */
  let pantoRefA = xa;
  let pantoRefB = xb;
  if (railcar) {
    curved.push([xb - curveLen, xb], [xa, xa + curveLen]);
    flat.push([xa + curveLen, xb - curveLen]);
    pantoRefA = xa + curveLen;
    pantoRefB = xb - curveLen;
  } else if (c.cabFront) {
    curved.push([mid, xb]);
    flat.push([xa, mid]);
  } else if (c.cabRear) {
    curved.push([xa, mid]);
    flat.push([mid, xb]);
  } else flat.push([xa, xb]);
  // At a cab the flat sides stop where the nose's flanks begin, set back by the rounding
  const sa = c.cabRear ? xa + D.roofRise : xa;
  const sb = c.cabFront ? xb - D.roofRise : xb;
  for (const [a, b] of curved) {
    const [a1, b1] = [a === xa ? sa : a, b === xb ? sb : b];
    g.add(box(b1 - a1, D.eaves - bb, W, grey, (a1 + b1) / 2, (bb + D.eaves) / 2, 0));
    const roof = new THREE.CylinderGeometry(W / 2, W / 2, b - a, 48, 1, false, 0, Math.PI)
      .rotateZ(Math.PI / 2)
      .scale(1, D.roofRise / (W / 2), 1);
    if (c.cabFront && b === xb) curveRoofEnd(roof, (b - a) / 2, -1, W / 2, D.roofRise);
    if (c.cabRear && a === xa) curveRoofEnd(roof, -(b - a) / 2, 1, W / 2, D.roofRise);
    g.add(mesh(roof, blue, (a + b) / 2, D.eaves, 0));
  }
  for (const [a, b] of flat) {
    g.add(box(b - a, top - bb, W, grey, (a + b) / 2, (bb + top) / 2, 0));
    // Black equipment box along the flat roof: 2 m in from a joint end, or 0.25 m clear of
    // the folded arm's reach at an end with a pantograph (raised or not)
    const inset = (p: Panto) => (p ? FOLDED_PANTO_REACH + 0.25 : 2);
    const a2 = a === pantoRefA ? a + inset(c.pantoRear) : a;
    const b2 = b === pantoRefB ? b - inset(c.pantoFront) : b;
    if (b2 - a2 > 0.5) g.add(box(b2 - a2, 0.32, 1.7, roofBlack, (a2 + b2) / 2, top + 0.16, 0));
  }
  // Blue band along both sides
  for (const side of [-1, 1]) {
    g.add(box(sb - sa, FLIRT_BAND.top - FLIRT_BAND.bottom, 0.01, bandMat, (sa + sb) / 2, bb + (FLIRT_BAND.bottom + FLIRT_BAND.top) / 2, side * (W / 2 + 0.004)));
  }
  // Equipment under the floor, between the bogies
  g.add(box((xb - xa) * 0.45, 0.45, W - 0.5, dark, mid, bb - 0.225, 0));
  // Low-floor skirt: the grey side comes further down, clear of a cab's end bogie
  // (bogie centre ± half its frame, plus a margin). At a gangway it covers the shared
  // bogie's wheels, then runs diagonally up from just beyond them to the body's end,
  // leaving the bogie's centre showing
  {
    const half = endWheelbase() / 2 + 0.45 + 0.35;
    const ka = c.cabRear ? -(c.len / 2 - consist.endBogie) + half : xa;
    const kb = c.cabFront ? c.len / 2 - consist.endBogie - half : xb;
    // Each end's outline, from its top (y1) down to its bottom (y0), as distances in from
    // the end. At a cab: the other trains' diagonal, all the way up. At a gangway: from
    // just beyond the shared bogie's wheels (wheelbase 2.7 m) the same diagonal, up to a
    // shelf over the bogie's centre, then flat out to the body's end
    const lean = SKIRT.lean;
    const shelf = RAIL_TOP + FLIRT_SKIRT_SHELF;
    const wheelEdge = 2.7 / 2 - UNIT_WHEEL_R - 0.08; // from the gangway's centre
    const endOutline = (cab: boolean, gangwayIn: number, y0: number, y1: number): [number, number][] => {
      if (cab) return [[(bb - y1) * lean, y1], [(bb - y0) * lean, y0]];
      const diag = (y: number) => gangwayIn - (y - FLIRT_SKIRT) * lean; // gangwayIn: the bottom corner, in from the body's end
      if (y1 <= shelf) return [[diag(y1), y1], [diag(y0), y0]];
      return [[0, y1], [0, shelf], [diag(shelf), shelf], [diag(y0), y0]];
    };
    const inA = c.cabRear ? 0 : wheelEdge - (xa + c.len / 2);
    const inB = c.cabFront ? 0 : wheelEdge - (c.len / 2 - xb);
    const outline = (y0: number, y1: number) => {
      const a = endOutline(c.cabRear, inA, y0, y1).map(([d, y]) => new THREE.Vector2(ka + d, y));
      const b = endOutline(c.cabFront, inB, y0, y1).map(([d, y]) => new THREE.Vector2(kb - d, y)).reverse();
      return new THREE.Shape([...a, ...b]);
    };
    if (kb - ka > 2 * (bb - FLIRT_SKIRT) * lean + 0.5) {
      const skirt = new THREE.ExtrudeGeometry(outline(FLIRT_SKIRT, bb + 0.01), { depth: W, bevelEnabled: false }).translate(0, 0, -W / 2);
      g.add(mesh(skirt, grey));
      // A blue line along its bottom edge
      const line = new THREE.ShapeGeometry(outline(FLIRT_SKIRT, RAIL_TOP + FLIRT_SKIRT_LINE));
      const lineMat = mat(BRB.blue, { roughness: 0.45, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
      for (const side of [-1, 1]) {
        const m = mesh(line, lineMat, 0, 0, side * (W / 2 + 0.004));
        m.castShadow = false; // thin double-sided panel
        g.add(m);
      }
    }
  }

  // One central pair of yellow sliding doors, with two tall windows
  const doors = unitDoors(c);
  const doorW = FLIRT_DOOR.w;
  const doorTop = RAIL_TOP + 3.25;
  const doorBottom = RAIL_TOP + FLIRT_DOOR_BOTTOM;
  const yellow = mat(BRB.yellow, { roughness: 0.45, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const doorGapMat = mat(0x34383c, { roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  for (const x of doors) {
    for (const side of [-1, 1]) {
      g.add(box(doorW, doorTop - doorBottom, 0.012, yellow, x, (doorBottom + doorTop) / 2, side * (W / 2 + 0.01)));
      // The gap between the leaves: depth-biased ahead of the yellow, so it still shows at a distance
      g.add(box(0.025, doorTop - doorBottom, 0.016, doorGapMat, x, (doorBottom + doorTop) / 2, side * (W / 2 + 0.014)));
      const [p0, p1] = FLIRT_DOOR.pane.map((y) => RAIL_TOP + y);
      for (const dx of [-FLIRT_DOOR.paneX, FLIRT_DOOR.paneX]) {
        const geo = new THREE.ShapeGeometry(roundedRect(FLIRT_DOOR.paneW, p1 - p0, 0.1) as THREE.Shape, 6);
        if (side < 0) geo.rotateY(Math.PI);
        g.add(mesh(geo, glass, x + dx, (p0 + p1) / 2, side * (W / 2 + 0.022)));
      }
    }
  }

  // Windows filling the spaces either side of the door: low in the low-floor part,
  // higher between a cab and its door (where the floor rises over the end bogie)
  const [pa, pb] = unitSaloon(c);
  // At a cab they start over the end bogie's inner wheel
  const CAB_WIN_END = consist.endBogie + endWheelbase() / 2 - D.nose; // from the body's end, where the nose begins
  const edges = [c.cabRear ? xa + CAB_WIN_END : pa + FLIRT_WIN.jointEnd, ...doors.flatMap((x) => [x - doorW / 2 - FLIRT_WIN.doorGap, x + doorW / 2 + FLIRT_WIN.doorGap]), c.cabFront ? xb - CAB_WIN_END : pb - FLIRT_WIN.jointEnd];
  for (let i = 0; i < edges.length; i += 2) {
    const [a, b] = [edges[i], edges[i + 1]];
    const span = b - a;
    if (span < 0.6) continue;
    // As many windows of about FLIRT_WIN.w as fit, with pillars between
    const P = FLIRT_WIN.pillar;
    const n = Math.max(1, Math.round((span + P) / (FLIRT_WIN.w + P)));
    const ww = (span - (n - 1) * P) / n;
    const cabSide = (i === 0 && c.cabRear) || (i === edges.length - 2 && c.cabFront);
    const [y0, y1] = (cabSide ? FLIRT_WIN.high : FLIRT_WIN.low).map((y) => RAIL_TOP + y);
    const winY = (y0 + y1) / 2;
    const winH = y1 - y0;
    for (let k = 0; k < n; k++) {
      for (const side of [-1, 1]) {
        onSide(new THREE.ShapeGeometry(roundedRect(ww, winH, 0.08) as THREE.Shape, 6), glass, a + ww / 2 + k * (ww + P), winY, side, 0.012);
      }
    }
  }

  // Lettering either side of the door (where there's room), in blue on the grey
  // below the band; left off where it would have to shrink too far
  const clear = doorW / 2 + 0.3;
  const m = mat(BRB.blue, { roughness: 0.5 });
  // Centred between the top of the wheel arch and the band
  for (const [a, b] of [[pa + 0.3, doors[0] - clear], [doors[0] + clear, pb - 0.3]]) addFittedLetters(g, letterFont(), stock.lettering, a, b, { cap: 0.26, minCap: 0.14, tracking: 0.12, mid: bb + FLIRT_BAND.bottom / 2, z: W / 2 + 0.014, m });

  // Cabs and pantographs
  if (c.cabFront) buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false });
  if (c.cabRear) buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index) });
  if (c.pantoFront) addUnitPantograph(g, pantoRefB - 1.0, -1, true, c.cabFront && !railcar ? undefined : top);
  if (c.pantoRear) addUnitPantograph(g, pantoRefA + 1.0, 1, false, c.cabRear && !railcar ? undefined : top);

  return unitRunningGear(g, c, dark);
}


const flirtPanelY = () => RAIL_TOP + FLIRT_WIN.driver[0];
function flirtFront(c: NoseCtx): void {
  const { bb, glass, tAtY, patch } = c;
  // Blue from the band up and over the top; a big wraparound windscreen
  patch((u) => tAtY(u, bb + FLIRT_NOSE_BLUE), () => 1, -1, 1, 0.006, mat(BRB.blue, { roughness: 0.45 }));
  patch((u) => tAtY(u, flirtPanelY()), () => 0.9, -0.84, 0.84, 0.012, glass);
}
function flirtCab(c: NoseCtx): void {
  const { D, bb, xF, dir } = c;
  const dx = xF - dir * FLIRT_DRIVER_DOOR.centre;
  const dw = FLIRT_DRIVER_DOOR.w;
  seamedDoor(c, dx, dw, bb + 0.06, D.eaves - 0.12, mat(0x10284f, { roughness: 0.8 }));
  driverDoorWindow(c, dx, RAIL_TOP + FLIRT_WIN.driver[0], RAIL_TOP + FLIRT_WIN.driver[1]);
  grabHandles(c, dx, dw, bb + 0.85, 0.5, mat(0xb0b4b8, { metalness: 0.6, roughness: 0.4 }));
}
function flirtSkirt(c: NoseCtx): void {
  const { W, bb, couplerY, tAtY, patch } = c;
  const h = bb - (RAIL_TOP + FLIRT_NOSE_SKIRT);
  plainSkirt(c, h, BRB.grey);
  // A black panel down the skirt's middle and up the nose to FLIRT_BLACK_ABOVE, 1.5 times as wide as tall
  const blackTop = couplerY + FLIRT_BLACK_ABOVE;
  const blackU = (1.5 * (blackTop - (bb - h))) / W;
  const blackMat = mat(0x141517, { roughness: 0.6, side: THREE.DoubleSide });
  skirtStrip(c, blackU, bb - h, blackMat, false);
  patch(() => 0, (u) => tAtY(u, blackTop), -blackU, blackU, 0.008, blackMat);
}

export const FLIRT: UnitType = {
  powerSupply: 'overhead', nose: FLIRT_NOSE, spec: EMU_SPECS.flirt, form: unitRun(flirtUnits), endWheelbase: 2.6, joint: () => [consist.dim.bodyBottom + 0.05, consist.dim.eaves - 0.03], build: makeFlirtCar, doors: flirtDoors,
  // Raised at the front of the second car, folded at the rear of the second-last
  pantos: (i, m) => [i === Math.min(1, m - 1) ? 'raised' : null, i === m - 1 - Math.min(1, m - 1) ? 'folded' : null],
};
