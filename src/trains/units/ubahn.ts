import * as THREE from 'three';
import { letterFont, letterGeometry } from '../../wallLetters';
import { box, flatOn, mat, mesh, meshFrom } from '../../util';
import { RAIL_TOP } from '../../railway';
import { stock } from '../../stock';
import type { Car, CarEnds, Drawbar, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { cornerArcs, curveRoofEnd, lampMaterial, lampOn, roundedRect } from '../kit/parts';
import { addFittedLetters } from '../kit/lettering';
import { bogieInset, EMU_SPECS, rankedUnits, UNIT_WHEEL_R, unitBody, unitDoors, unitRun, unitRunningGear, unitSaloon, windowLayout } from '../kit/units';
import { buildNose, headTailLamp, type NoseCtx, noseEmblem, type NoseFrame, noseRound, type NoseType, plainSkirt, roundedNosePanel, uprightOn } from '../kit/nose';

/** How the C2's sets rank, best first: 6 cars (as run), then 4, 5 (the shortest it's built to run), then shorter. */
const UBAHN_UNIT_RANK: Record<number, number> = { 6: 0, 4: 1, 5: 2, 3: 3, 2: 4, 1: 5 };

/**
 * The Munich U-Bahn's C2 (heights above the rails): a dark grey band along the bottom, silver
 * above it, light blue with the windows, silver from the doors' tops up round the roof's edges,
 * a dark grey roof stripe that runs down into the front's dark mask.
 */
const UB = {
  blue: 0x5a7cb8, silver: 0xbac1c9, roof: 0x4a4f55, dark: 0x50565e, glass: 0x1e252c,
  /** The roof's dark grey stripe's half-width (a fraction of the body's): as wide as the windscreen's mask, which it runs down into; silver beyond, down to the doors' tops. */
  roofU: 0.78,
  /** The dark band's top and the silver's top (the blue directly above it); the windows (bottom, top), the pillar between a pair, the gap to a door, the window by a cab's width as a fraction. */
  darkTop: 1.36, silverTop: 1.75, win: [1.8, 3.04], pillar: 0.2, doorGap: 0.35, noseWinRatio: 0.6,
  /** The window width the layout keeps nearest, by choosing the number of doors. */
  winTarget: 1.45,
  /** Doors: width (two leaves), bottom (the floor), top; each leaf's window width and (bottom, top). */
  door: { w: 1.57, bottom: 1.1, top: 3.24, paneW: 0.58, pane: [1.8, 3.04] },
  /** The step under each passenger door: its width (wider than the door), its top level with the door's bottom. */
  stepW: 2.1,
  /** The front's mask: its bottom; its glass (bottom, top, half-width as a fraction). */
  maskBottom: 1.36, glassY: [1.8, 3.2], glassU: 0.7,
  /** The cab's door: its back edge ahead of where the flank's curve starts (room for the seam), its width (one passenger door leaf's), its window's width. */
  cabDoor: { back: 0.0125, w: 1.57 / 2, paneW: 0.46 },
  /** The cab's side window: its glass's upright rear edge ahead of the door's front, and its front edge's inset inside the silver's edge. */
  cabWin: { gap: 0.245, inset: 0.2 },
  /** Bogie centres in from a car's end at a gangway (a cab's: EMU_SPECS.ubahn.endBogie), and their wheelbase. */
  bogieIn: 3.4, wheelbase: 2.1,
};
/**
 * The Munich U-Bahn's A-class (heights above the rails): light blue all over, a cream band
 * round the windows; at the front a three-pane windscreen, a destination display above it.
 */
const UBA = {
  blue: 0x3a8fd0, cream: 0xf1ead4, under: 0x3a3d41, glass: 0x26303a,
  /** The cream band (bottom, top); the windows (bottom, top); the passenger and end windows' width-to-height ratio; the door windows' width; the pillar between a pair; the corners' radius (a passenger window's top pane twice that tall). */
  band: [1.78, 3.02], win: [1.85, 2.95], winRatio: 1.4, endWinRatio: 1.6, doorWinW: 0.52, pillar: 0.16, winR: 0.08,
  /** Doors: width (two leaves), bottom, top. */
  door: { w: 1.3, bottom: 1.1 /* the floor */, top: 3.0 },
  /** The cab's door: its front edge behind where the nose's corner rounding starts, its width. */
  cabDoor: { front: 0.05, w: 0.6 },
  /** The front: the windscreen's centre pane (half-width), its side panes (from, to), the destination display (half-width, bottom, top), the lamp housings' width. */
  screenU: 0.55, sideU: [0.62, 0.9995] /* back to where the nose's curve starts */, display: [0.45, 3.08, 3.33], lampW: 0.36,
  /** The lamps' and the logo between them's height: centred between the floor and the cream band. */
  get lampY() {
    return (this.door.bottom + this.band[0]) / 2;
  },
  /** How wide the roof is flat across the middle (it curves down only beside that). */
  roofFlat: 1.7,
};
/** The A-class's real car length (the registry repeats it as the default length). */
const UBA_LENGTH = 18.0;
const y = (h: number) => RAIL_TOP + h;

/** The C2's nose in side view, from its face (xF, at the body's bottom) back to where it meets the roof (xR, at the eaves). */
function ubahnNoseCurve(xF: number, xR: number, bb: number, eaves: number): THREE.CubicBezierCurve {
  const n = xR - xF;
  return new THREE.CubicBezierCurve(
    new THREE.Vector2(xF, bb),
    new THREE.Vector2(xF + 0.04 * n, bb + 0.75 * (eaves - bb)),
    new THREE.Vector2(xF + 0.3 * n, eaves - 0.01),
    new THREE.Vector2(xR, eaves),
  );
}
const C2_NOSE: NoseType = {
  body: () => UB.blue,
  profile: (f) => ubahnNoseCurve(f.xF, f.xR, f.bb, f.eavesN),
  flankStripes: c2FlankStripes,
  front: c2Front,
  logo: c2Logo,
  lamps: c2Lamps,
  skirt: c2Skirt,
};
/** The A's front in plan: a quarter circle at each corner, as deep as the rounding, and flat between. */
const aPlan = (u: number) => cornerArcs(noseRound() / (consist.dim.width / 2))(u);
/** The A's roof in section (height over its rise, u across from −1 to 1): flat across the middle UBA.roofFlat, a quarter ellipse down each side. */
const aRoof = (u: number) => {
  const flat = UBA.roofFlat / consist.dim.width;
  const a = Math.abs(u) - flat;
  return a <= 0 ? 1 : Math.sqrt(Math.max(0, 1 - (a / (1 - flat)) ** 2));
};
const A_NOSE: NoseType = {
  body: () => UBA.blue,
  profile: aProfile,
  plan: aPlan,
  roof: aRoof,
  couplerY: (c) => c.bb, // (centred on the body's bottom edge)
  flankStripes: (c) => c.flankStripe(RAIL_TOP + UBA.band[0], RAIL_TOP + UBA.band[1], UBA.cream),
  front: aFront,
  logo: (c) => noseEmblem(c, RAIL_TOP + UBA.lampY, 0.01, 0.45, 0xffffff),
  lamps: aLamps,
};
export const C2_UNIT = { ownBogies: true, endWheelbase: UB.wheelbase, single: ubahnSingle, inset: ubahnBogieInset };

/** A C2 car's side: the doors' centres and every window's centre and width, the end window by a cab narrower. */
export function ubahnLayout(c: CarEnds): { doors: number[]; windows: { x: number; w: number }[] } {
  return windowLayout(c, {
    margin: [0.2, 0.45], doorW: UB.door.w, gap: UB.doorGap, pillar: UB.pillar,
    endRatio: (cab) => (cab ? UB.noseWinRatio : 1), target: UB.winTarget,
  });
}

/** Clearance under the floor beside a bogie's centre (its frame) or a single axle's (its wheel), for the equipment boxes. */
function ubahnUnderClear(single: boolean): number {
  return single ? UNIT_WHEEL_R + 0.3 : UB.wheelbase / 2 + 0.9;
}
/** Whether a car is too short for even the smallest equipment box (0.9 m) between its bogies: then it runs on single axles. */
function ubahnSingle(c: CarEnds): boolean {
  const inF = Math.min(c.cabFront ? consist.endBogie : UB.bogieIn, c.len / 2 - 1.6);
  const inR = Math.min(c.cabRear ? consist.endBogie : UB.bogieIn, c.len / 2 - 1.6);
  return c.len - inF - inR - 2 * ubahnUnderClear(false) < 0.9;
}
/** A bogie's centre in from the car's end (UB.bogieIn at a gangway, consist.endBogie at a cab), or a single axle's on a short car. */
function ubahnBogieInset(c: CarEnds, front: boolean): number {
  const cab = front ? c.cabFront : c.cabRear;
  if (ubahnSingle(c)) return Math.max(cab ? 2.4 : 1.8, c.len * 0.2);
  return Math.min(cab ? consist.endBogie : UB.bogieIn, c.len / 2 - 1.6);
}

/** An A-class car's side: an end window, a door, a pair of windows between each two doors, an end window. */
function aLayout(c: CarEnds): { doors: number[]; windows: { x: number; w: number }[] } {
  const target = UBA.winRatio * (UBA.win[1] - UBA.win[0]);
  // The door-to-window gap that makes the windows exactly winRatio at the real length (a cab
  // car with three doors), kept the same at every length.
  const [m0, m1] = [0.15, 0.35];
  const ref = { len: UBA_LENGTH + consist.cabExtra, cabFront: true, cabRear: false };
  const [ra, rb] = unitSaloon(ref);
  const span = rb - m1 - (ra + m0);
  const n = 3;
  const gap = (span - n * UBA.door.w - (n - 1) * UBA.pillar - target * (2 + 2 * (n - 1))) / (2 * n);
  return windowLayout(c, { margin: [m0, m1], doorW: UBA.door.w, gap, pillar: UBA.pillar, endRatio: () => 1, target });
}

/** What an A-class car's parts share: its frame along x and its materials. */
interface ACar {
  c: UnitCar;
  g: THREE.Group;
  W: number;
  bb: number;
  xa: number;
  xb: number;
  /** Where the straight body ends: at a coupled end, the end's rounding (UBA.winR) short of it. */
  ra: number;
  rb: number;
  m: { blue: THREE.Material; cream: THREE.Material; dark: THREE.Material; glass: THREE.Material; seam: THREE.Material };
}

function aCar(c: UnitCar): ACar {
  const D = consist.dim;
  const m = {
    blue: mat(UBA.blue, { roughness: 0.45 }),
    cream: mat(UBA.cream, { roughness: 0.45 }),
    dark: mat(UBA.under, { roughness: 0.8 }),
    glass: mat(UBA.glass, { roughness: 0.12, metalness: 0.4, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    seam: mat(0x24282c, { roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
  };
  const [xa, xb] = unitBody(c);
  const ER = UBA.winR;
  return { c, g: new THREE.Group(), W: D.width, bb: D.bodyBottom, xa, xb, ra: c.cabRear ? xa : xa + ER, rb: c.cabFront ? xb : xb - ER, m };
}

/** The A's body: blue, the cream band along the flat sides (which stop at a cab where the nose's corners begin), the roof to aRoof's section. */
function aBody(k: ACar): void {
  const { c, g, W, bb, ra, rb, m } = k;
  const D = consist.dim;
  const bodyL = rb - ra;
  const sa = c.cabRear ? k.xa + noseRound() : ra;
  const sb = c.cabFront ? k.xb - noseRound() : rb;
  const sideMid = (sa + sb) / 2;
  g.add(box(sb - sa, D.eaves - bb, W, m.blue, sideMid, (bb + D.eaves) / 2, 0));
  g.add(box(sb - sa + 0.01, y(UBA.band[1]) - y(UBA.band[0]), W + 0.012, m.cream, sideMid, (y(UBA.band[0]) + y(UBA.band[1])) / 2, 0));
  const roof = new THREE.CylinderGeometry(W / 2, W / 2, bodyL, 48, 1, false, 0, Math.PI)
    .rotateZ(Math.PI / 2)
    .scale(1, D.roofRise / (W / 2), 1);
  const rp = roof.attributes.position;
  for (let i = 0; i < rp.count; i++) if (rp.getY(i) > 1e-6) rp.setY(i, D.roofRise * aRoof(rp.getZ(i) / (W / 2)));
  roof.computeVertexNormals();
  if (c.cabFront) curveRoofEnd(roof, bodyL / 2, -1, W / 2, noseRound(), false, aPlan);
  if (c.cabRear) curveRoofEnd(roof, -bodyL / 2, 1, W / 2, noseRound(), false, aPlan);
  g.add(mesh(roof, m.blue, (ra + rb) / 2, D.eaves, 0));
}

/** The section's line `line(d)` (inset by d) swept round a quarter circle of radius UBA.winR from the straight body's end x0, facing e. */
function aLoft(k: ACar, x0: number, e: 1 | -1, line: (d: number) => THREE.Vector2[], m: THREE.Material): void {
  const ER = UBA.winR;
  const N = 8;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const th = (i / N) * (Math.PI / 2);
    const pts = line(ER * (1 - Math.cos(th)));
    const x = x0 + e * ER * Math.sin(th);
    const cols = pts.length;
    for (const p of pts) pos.push(x, p.y, p.x);
    if (i) for (let j = 1; j < cols; j++) {
      const a = (i - 1) * cols + j - 1;
      idx.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
    }
  }
  k.g.add(meshFrom(pos, idx, new THREE.MeshStandardMaterial({ color: (m as THREE.MeshStandardMaterial).color, roughness: 0.45, side: THREE.DoubleSide }), true));
}

/**
 * A coupled end (facing e, the straight body ending at x0): the body's section swept round a
 * quarter circle, the cream band carried round it, then the flat end face with a window two thirds
 * as tall as the passenger windows, its top level with theirs.
 */
function aCoupledEnd(k: ACar, e: 1 | -1, x0: number): void {
  const { g, W, bb, m } = k;
  const D = consist.dim;
  const ER = UBA.winR;
  const hw = W / 2;
  const rise = D.roofRise;
  /** The section inset by d: up one side from yLo to yHi, or over the roof's arch. */
  const sideLine = (d: number, yLo: number, yHi: number, sgn: number) => [new THREE.Vector2(sgn * (hw - d), yLo), new THREE.Vector2(sgn * (hw - d), yHi)];
  const archLine = (d: number) =>
    Array.from({ length: 25 }, (_, i) => {
      const u = Math.cos((i / 24) * Math.PI);
      return new THREE.Vector2(u * (hw - d), D.eaves + aRoof(u) * Math.max(0.01, rise - d));
    });
  const [c0, c1] = [y(UBA.band[0]), y(UBA.band[1])];
  for (const sgn of [-1, 1]) {
    aLoft(k, x0, e, (d) => sideLine(d, bb, c0, sgn), m.blue);
    aLoft(k, x0, e, (d) => sideLine(d, c0, c1, sgn), m.cream);
    aLoft(k, x0, e, (d) => sideLine(d, c1, D.eaves, sgn), m.blue);
  }
  aLoft(k, x0, e, archLine, m.blue);
  const face = [new THREE.Vector2(-(hw - ER), bb), new THREE.Vector2(hw - ER, bb), ...archLine(ER)];
  const fg = new THREE.ShapeGeometry(new THREE.Shape(face.map((p) => new THREE.Vector2(p.x, p.y))));
  fg.rotateY(e > 0 ? Math.PI / 2 : -Math.PI / 2);
  g.add(mesh(fg, new THREE.MeshStandardMaterial({ color: UBA.blue, roughness: 0.45, side: THREE.DoubleSide }), x0 + e * ER, 0, 0));
  const w1 = y(UBA.win[1]);
  const ewH = ((UBA.win[1] - UBA.win[0]) * 2) / 3;
  const ew = new THREE.ShapeGeometry(roundedRect(UBA.endWinRatio * ewH, ewH, UBA.winR) as THREE.Shape, 6).rotateY(e > 0 ? Math.PI / 2 : -Math.PI / 2);
  const em = mesh(ew, m.glass, x0 + e * (ER + 0.006), w1 - ewH / 2, 0);
  em.castShadow = false;
  g.add(em);
}

/** Equipment boxes under a U-Bahn car's floor, between the bogies. */
function ubahnUnderframe(c: CarEnds, g: THREE.Group, m: THREE.Material): void {
  const { width: W, bodyBottom: bb } = consist.dim;
  const clear = ubahnUnderClear(ubahnSingle(c));
  const x0 = -c.len / 2 + bogieInset(c, false) + clear;
  const x1 = c.len / 2 - bogieInset(c, true) - clear;
  const pattern = [[1.6, 0.5], [0.9, 0.38], [2.2, 0.55], [1.2, 0.42], [1.8, 0.5]];
  let x = x0;
  for (let i = 0; x < x1 - 0.5; i++) {
    const [l0, h] = pattern[i % pattern.length];
    const l = Math.min(l0, x1 - x);
    g.add(box(l, h, W - 0.5, m, x + l / 2, bb - h / 2, 0));
    x += l + 0.35;
  }
}

/** A door's seams round it, from x0 to x1, on one side. */
function aSeams(k: ACar, x0: number, x1: number, side: number): void {
  const z = side * (k.W / 2 + 0.01);
  const [d0, d1] = [y(UBA.door.bottom), y(UBA.door.top)];
  for (const x of [x0, x1]) k.g.add(box(0.025, d1 - d0, 0.008, k.m.seam, x, (d0 + d1) / 2, z));
  for (const yy of [d0, d1]) k.g.add(box(x1 - x0 + 0.025, 0.025, 0.008, k.m.seam, (x0 + x1) / 2, yy, z));
}

/** A pane w by h, centred, with only its top or only its bottom corners rounded to r. */
function halfRounded(w: number, h: number, r: number, top: boolean): THREE.ShapeGeometry {
  const sh = new THREE.Shape();
  const [x0, x1, y0, y1] = [-w / 2, w / 2, -h / 2, h / 2];
  if (top) {
    sh.moveTo(x0, y0);
    sh.lineTo(x1, y0);
    sh.lineTo(x1, y1 - r);
    sh.quadraticCurveTo(x1, y1, x1 - r, y1);
    sh.lineTo(x0 + r, y1);
    sh.quadraticCurveTo(x0, y1, x0, y1 - r);
  } else {
    sh.moveTo(x0 + r, y0);
    sh.lineTo(x1 - r, y0);
    sh.quadraticCurveTo(x1, y0, x1, y0 + r);
    sh.lineTo(x1, y1);
    sh.lineTo(x0, y1);
    sh.lineTo(x0, y0 + r);
    sh.quadraticCurveTo(x0, y0, x0 + r, y0);
  }
  return new THREE.ShapeGeometry(sh, 6);
}

/**
 * A window at x, w wide, on one side, split: 'top' (passenger windows) a top pane twice the corners'
 * radius tall above a bar; 'half' (the cab door's) at half its height; 'none' (the doors') one pane.
 */
function aPane(k: ACar, barMat: THREE.Material, x: number, w: number, side: number, split: 'top' | 'half' | 'none' = 'top'): void {
  const { g, W } = k;
  const r = UBA.winR;
  const bar = 0.03;
  const [y0, y1] = UBA.win.map(y);
  const parts: [THREE.BufferGeometry, number][] = [];
  if (split === 'none') parts.push([new THREE.ShapeGeometry(roundedRect(w, y1 - y0, r) as THREE.Shape, 6), (y0 + y1) / 2]);
  else {
    const topH = split === 'top' ? 2 * r : (y1 - y0 - bar) / 2;
    const yb = y1 - topH - bar / 2; // the bar's middle
    parts.push([halfRounded(w, topH, r, true), y1 - topH / 2], [halfRounded(w, yb - bar / 2 - y0, r, false), (y0 + yb - bar / 2) / 2]);
    g.add(box(w, bar, 0.006, barMat, x, yb, side * (W / 2 + 0.014)));
  }
  for (const [geo, cy] of parts) flatOn(g, W / 2)(geo, k.m.glass, x, cy, side, 0.014);
}

/** Both sides: the doors in their seams, a window in each leaf; the windows; the cab's narrow door just behind the front's rounded corner, a step under it. */
function aSides(k: ACar): void {
  const { c, g, W } = k;
  const D = consist.dim;
  const DR = UBA.door;
  const barMat = mat(0xc4c8cc, { metalness: 0.5, roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const layout = aLayout(c);
  for (const side of [-1, 1]) {
    for (const x of layout.doors) {
      aSeams(k, x - DR.w / 2, x + DR.w / 2, side);
      g.add(box(0.025, y(DR.top) - y(DR.bottom), 0.016, k.m.seam, x, (y(DR.bottom) + y(DR.top)) / 2, side * (W / 2 + 0.014)));
      for (const e of [-1, 1]) aPane(k, barMat, x + (e * DR.w) / 4, UBA.doorWinW, side, 'none');
    }
    for (const win of layout.windows) aPane(k, barMat, win.x, win.w, side);
    for (const [cab, e] of [[c.cabFront, 1], [c.cabRear, -1]] as const) {
      if (!cab) continue;
      const front = e * (c.len / 2 - D.nose - noseRound() - UBA.cabDoor.front);
      const back = front - e * UBA.cabDoor.w;
      aSeams(k, Math.min(front, back), Math.max(front, back), side);
      aPane(k, barMat, (front + back) / 2, UBA.doorWinW, side, 'half');
      g.add(box(UBA.cabDoor.w + 0.1, 0.03, 0.08, mat(0xa9afb6, { metalness: 0.4, roughness: 0.45 }), (front + back) / 2, y(DR.bottom) - 0.015, side * (W / 2 + 0.04)));
    }
  }
}

/** A Munich U-Bahn A-class car: a cab with a narrow door behind it at one end, short-coupled to its partner at the other. */
function makeACar(c: UnitCar, index: number): Car {
  const k = aCar(c);
  const { g } = k;
  aBody(k);
  if (!c.cabFront) aCoupledEnd(k, 1, k.rb);
  if (!c.cabRear) aCoupledEnd(k, -1, k.ra);
  ubahnUnderframe(c, g, k.m.dark);
  aSides(k);
  if (c.cabFront) buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false, bogieIn: bogieInset(c, true) });
  if (c.cabRear) buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index), bogieIn: bogieInset(c, false) });
  return unitRunningGear(g, c, k.m.dark);
}

/** What a C2 car's parts share. */
interface C2Car {
  c: UnitCar;
  g: THREE.Group;
  W: number;
  bb: number;
  xa: number;
  xb: number;
  onSide: ReturnType<typeof flatOn>;
  m: { blue: THREE.Material; dark: THREE.Material; glass: THREE.Material };
}

function c2Car(c: UnitCar): C2Car {
  const D = consist.dim;
  const g = new THREE.Group();
  const m = {
    blue: mat(UB.blue, { roughness: 0.45 }),
    dark: mat(0x4b5057, { roughness: 0.8 }),
    glass: mat(UB.glass, { roughness: 0.12, metalness: 0.4, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
  };
  const [xa, xb] = unitBody(c);
  return { c, g, W: D.width, bb: D.bodyBottom, xa, xb, onSide: flatOn(g, D.width / 2), m };
}

/**
 * The C2's body: blue, its bands along the flat sides (which stop at a cab where the nose's flanks
 * begin), silver from the doors' tops up to the eaves; a low arched roof, silver, a dark grey stripe
 * over all but its edges.
 */
function c2Body(k: C2Car): void {
  const { c, g, W, bb, xa, xb } = k;
  const D = consist.dim;
  const bodyL = xb - xa;
  const mid = (xa + xb) / 2;
  const sa = c.cabRear ? xa + noseRound() : xa;
  const sb = c.cabFront ? xb - noseRound() : xb;
  const sideL = sb - sa;
  const sideMid = (sa + sb) / 2;
  g.add(box(sideL, D.eaves - bb, W, k.m.blue, sideMid, (bb + D.eaves) / 2, 0));
  g.add(box(sideL + 0.01, y(UB.darkTop) - bb, W + 0.012, mat(UB.dark, { roughness: 0.6 }), sideMid, (bb + y(UB.darkTop)) / 2, 0));
  g.add(box(sideL + 0.01, y(UB.silverTop) - y(UB.darkTop), W + 0.012, mat(UB.silver, { roughness: 0.4 }), sideMid, (y(UB.darkTop) + y(UB.silverTop)) / 2, 0));
  const silver = mat(UB.silver, { roughness: 0.4 });
  if (D.eaves - y(UB.door.top) > 0.005) g.add(box(sideL + 0.01, D.eaves - y(UB.door.top), W + 0.012, silver, sideMid, (y(UB.door.top) + D.eaves) / 2, 0));
  /** Part of the roof's arch from angle θ0 over θ: rounded at a cab end. */
  const arch = (r: number, segments: number, open: boolean, th0: number, th: number) => {
    const geo = new THREE.CylinderGeometry(r, r, bodyL, segments, 1, open, th0, th)
      .rotateZ(Math.PI / 2)
      .scale(1, D.roofRise / (W / 2), 1);
    if (c.cabFront) curveRoofEnd(geo, bodyL / 2, -1, W / 2, noseRound());
    if (c.cabRear) curveRoofEnd(geo, -bodyL / 2, 1, W / 2, noseRound());
    return geo;
  };
  g.add(mesh(arch(W / 2, 48, false, 0, Math.PI), silver, mid, D.eaves, 0));
  const roofMat = mat(UB.roof, { roughness: 0.6 });
  const u = UB.roofU;
  const sm = mesh(arch(W / 2 + 0.006, 32, true, Math.acos(u), Math.acos(-u) - Math.acos(u)), roofMat, mid, D.eaves, 0);
  sm.castShadow = false;
  g.add(sm);
}

/** The passenger doors in the body's colours, outlined by their seams, a tall window in each leaf, a step along the bottom level with the floor. */
function c2Doors(k: C2Car, doors: number[], seamMat: THREE.Material, stepMat: THREE.Material): void {
  const { g, W } = k;
  const DR = UB.door;
  const d0 = y(DR.bottom);
  // (the top seam's upper edge on the silver's lower edge)
  const st = y(DR.top) - 0.0125;
  for (const x of doors) {
    for (const side of [-1, 1]) {
      const z = side * (W / 2 + 0.01);
      const [x0, x1] = [x - DR.w / 2, x + DR.w / 2];
      for (const sx of [x0, x1]) g.add(box(0.025, st - d0, 0.008, seamMat, sx, (d0 + st) / 2, z));
      for (const yy of [d0, st]) g.add(box(x1 - x0 + 0.025, 0.025, 0.008, seamMat, (x0 + x1) / 2, yy, z));
      // (the leaves' meeting edges)
      g.add(box(0.025, y(DR.top) - y(DR.bottom), 0.016, k.m.dark, x, (y(DR.bottom) + y(DR.top)) / 2, side * (W / 2 + 0.014)));
      g.add(box(UB.stepW, 0.03, 0.06, stepMat, x, y(DR.bottom) - 0.015, side * (W / 2 + 0.03)));
      for (const e of [-1, 1]) {
        k.onSide(new THREE.ShapeGeometry(roundedRect(DR.paneW, DR.pane[1] - DR.pane[0], 0.02) as THREE.Shape, 2), k.m.glass, x + (e * DR.w) / 4, y((DR.pane[0] + DR.pane[1]) / 2), side, 0.02);
      }
    }
  }
}

/**
 * The side window ahead of a cab's door (its rear edge at x = rear), in a black border: an upright
 * rear edge, its front edge following the flank's outline (the nose's side profile `curve`, end e)
 * UB.cabWin.inset inside it, its bottom level with the other windows'.
 */
function c2CabSideWindow(k: C2Car, curve: THREE.CubicBezierCurve, e: 1 | -1, rear: number, side: number): void {
  const outline = curve.getPoints(160).map((p) => new THREE.Vector2(p.x - e * noseRound(), p.y));
  const offsetLine = (off: number) =>
    outline.slice(1, -1).map((p, i) => {
      const a = outline[i];
      const b = outline[i + 2];
      // (inwards: back from the face and down from the top)
      const n = new THREE.Vector2(-(b.y - a.y), b.x - a.x).multiplyScalar(e).normalize();
      return p.clone().addScaledVector(n, off);
    });
  for (const [ins, m1, out] of [[0, mat(0x111214, { roughness: 0.5, side: THREE.DoubleSide }), 0.012], [0.035, mat(UB.glass, { roughness: 0.12, metalness: 0.4, side: THREE.DoubleSide }), 0.018]] as const) {
    const y0 = y(UB.door.pane[0]) + ins;
    const r0 = rear - e * (0.035 - ins);
    const line = offsetLine(UB.cabWin.inset - 0.035 + ins);
    // The offset outline from where it crosses the bottom up to where it crosses the rear edge.
    const pts: THREE.Vector2[] = [new THREE.Vector2(r0, y0)];
    let started = false;
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      if (!started) {
        if ((a.y - y0) * (b.y - y0) <= 0 && a.y !== b.y) {
          pts.push(a.clone().lerp(b, (y0 - a.y) / (b.y - a.y)));
          started = true;
        }
        continue;
      }
      if ((a.x - r0) * (b.x - r0) <= 0 && a.x !== b.x) {
        pts.push(a.clone().lerp(b, (r0 - a.x) / (b.x - a.x)));
        break;
      }
      pts.push(b.clone());
    }
    if (pts.length < 3) continue;
    const wg = new THREE.ShapeGeometry(new THREE.Shape(pts));
    const pos = wg.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, side * (k.W / 2 + out));
    pos.needsUpdate = true;
    wg.computeVertexNormals();
    const wm = mesh(wg, m1);
    wm.castShadow = false;
    k.g.add(wm);
  }
}

/** The cab's door in the nose's flank (end e), its top front corner following the flank's curved top edge; the side window ahead of it. */
function c2CabDoor(k: C2Car, e: 1 | -1, seamMat: THREE.Material): void {
  const { c, g, W } = k;
  const D = consist.dim;
  const DR = UB.door;
  const end = e * (c.len / 2 - D.nose);
  const curve = ubahnNoseCurve(e * (c.len / 2), end, k.bb, D.eaves);
  /** The flank's top edge at x: the side profile, set back by the corners' rounding. */
  const flankTop = (x: number) => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 30; i++) {
      const m = (lo + hi) / 2;
      if ((curve.getPoint(m).x - e * noseRound() - x) * e > 0) lo = m;
      else hi = m;
    }
    return curve.getPoint((lo + hi) / 2).y;
  };
  // (the flank's curve starts the corners' rounding behind the nose's end)
  const back = end - e * noseRound() + e * UB.cabDoor.back;
  const front = back + e * UB.cabDoor.w;
  const N = 12;
  const xs = Array.from({ length: N + 1 }, (_, i) => back + ((front - back) * i) / N);
  /** Its top seam's upper edge on the silver (the doors' tops, or the flank's curved top edge), less inset. */
  const topAt = (x: number, inset: number) => Math.min(y(DR.top), flankTop(x)) - 0.0125 - inset;
  const d0 = y(DR.bottom);
  for (const side of [-1, 1]) {
    const z = side * (W / 2 + 0.01);
    for (const x of [back, front]) g.add(box(0.025, topAt(x, 0) - d0, 0.008, seamMat, x, (d0 + topAt(x, 0)) / 2, z));
    g.add(box(UB.cabDoor.w + 0.025, 0.025, 0.008, seamMat, (back + front) / 2, d0, z));
    for (let i = 0; i < N; i++) {
      const [xa, xb] = [xs[i], xs[i + 1]];
      const [ya, yb] = [topAt(xa, 0), topAt(xb, 0)];
      const seg = box(Math.hypot(xb - xa, yb - ya) + 0.02, 0.025, 0.008, seamMat, (xa + xb) / 2, (ya + yb) / 2, z);
      seg.rotation.z = Math.atan2(yb - ya, xb - xa);
      g.add(seg);
    }
    // The window: its bottom level with the others'; its top as far below the door's top as theirs, following it forwards.
    const m0 = (back + front) / 2;
    const hw = UB.cabDoor.paneW / 2;
    const pts: THREE.Vector2[] = [new THREE.Vector2(-hw, y(DR.pane[0])), new THREE.Vector2(hw, y(DR.pane[0]))];
    for (let i = 0; i <= 10; i++) {
      const lx = hw - (2 * hw * i) / 10;
      pts.push(new THREE.Vector2(lx, topAt(m0 + lx * side, topAt(back, 0) - y(DR.pane[1]))));
    }
    k.onSide(new THREE.ShapeGeometry(new THREE.Shape(pts)), k.m.glass, m0, 0, side, 0.02);
    c2CabSideWindow(k, curve, e, front + e * UB.cabWin.gap, side);
  }
}

/** The windows, nearly square-cornered; the lettering between each pair of doors, on the silver. */
function c2WindowsAndLettering(k: C2Car, doors: number[]): void {
  const { c, g, W } = k;
  const pb = unitSaloon(c)[1];
  const clear = UB.door.w / 2 + UB.doorGap;
  const [w0, w1] = UB.win.map(y);
  for (const win of ubahnLayout(c).windows) {
    for (const side of [-1, 1]) k.onSide(new THREE.ShapeGeometry(roundedRect(win.w, w1 - w0, 0.02) as THREE.Shape, 2), k.m.glass, win.x, (w0 + w1) / 2, side, 0.012);
  }
  const gaps = doors.length > 1 ? doors.slice(1).map((x, i) => [doors[i] + clear, x - clear]) : [[doors[0] + clear, pb - 0.3]];
  const m = mat(0x3d6fc0, { roughness: 0.5 });
  const letterMid = (y(UB.darkTop) + y(UB.silverTop)) / 2;
  for (const [a, b] of gaps) addFittedLetters(g, letterFont(), stock.lettering, a, b, { cap: 0.2, minCap: 0.1, tracking: 0.12, mid: letterMid, z: W / 2 + 0.012, m });
}

/** A Munich U-Bahn C2 car on its own bogies (single axles if too short), with the front at a cab. */
function makeC2Car(c: UnitCar, index: number): Car {
  const k = c2Car(c);
  const { g } = k;
  c2Body(k);
  ubahnUnderframe(c, g, mat(0x3a3e43, { roughness: 0.75 }));
  const doors = unitDoors(c);
  const seamMat = mat(0x2a2e33, { roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  c2Doors(k, doors, seamMat, mat(0xa9afb6, { metalness: 0.4, roughness: 0.45 }));
  if (c.cabFront) c2CabDoor(k, 1, seamMat);
  if (c.cabRear) c2CabDoor(k, -1, seamMat);
  c2WindowsAndLettering(k, doors);
  if (c.cabFront) buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false, bogieIn: bogieInset(c, true) });
  if (c.cabRear) buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index), bogieIn: bogieInset(c, false) });
  return unitRunningGear(g, c, k.m.dark);
}


function c2FlankStripes(c: NoseCtx): void {
  const { D, bb, flankStripe } = c;
  flankStripe(bb, RAIL_TOP + UB.darkTop, UB.dark);
  flankStripe(RAIL_TOP + UB.darkTop, RAIL_TOP + UB.silverTop, UB.silver);
  if (D.eaves - (RAIL_TOP + UB.door.top) > 0.005) flankStripe(RAIL_TOP + UB.door.top, D.eaves, UB.silver);
}
function c2Front(c: NoseCtx): void {
  const { D, bb, glass, tAtY, patch } = c;
  const silverM = mat(UB.silver, { roughness: 0.4 });
  const yy = (h: number) => RAIL_TOP + h;
  patch((u) => tAtY(u, bb), (u) => tAtY(u, yy(UB.darkTop)), -1, 1, 0.006, mat(UB.dark, { roughness: 0.6 }));
  patch((u) => tAtY(u, yy(UB.darkTop)), (u) => tAtY(u, yy(UB.silverTop)), -1, 1, 0.006, silverM);
  // The whole curved surface beside the mask is silver: the blue is only on the flat sides.
  patch((u) => tAtY(u, yy(UB.silverTop)), () => 1, -1, 1, 0.008, silverM);
  patch((u) => tAtY(u, yy(UB.maskBottom)), (u) => tAtY(u, D.eaves), -UB.roofU, UB.roofU, 0.011, mat(0x16191c, { roughness: 0.35 }));
  patch((u) => tAtY(u, D.eaves), () => 1, -UB.roofU, UB.roofU, 0.012, mat(UB.roof, { roughness: 0.6 }));
  patch((u) => tAtY(u, yy(UB.glassY[0])), (u) => tAtY(u, yy(UB.glassY[1])), -UB.glassU, UB.glassU, 0.016, glass);
}
function c2Logo(c: NoseCtx): void {
  noseEmblem(c, RAIL_TOP + (UB.maskBottom + UB.glassY[0]) / 2, 0.016, (0.8 * (UB.glassY[0] - UB.maskBottom)) / 0.739, 0xffffff);
}
function c2Lamps(c: NoseCtx): void {
  for (const u of [-0.86, 0.86]) headTailLamp(c, u, c.tAtY(u, RAIL_TOP + (UB.darkTop + UB.silverTop) / 2), 0.14, 0.1);
}
/** The C2's skirt: down to the coupler's middle, back along the sides to the driver's door's back edge, square there. */
function c2Skirt(c: NoseCtx): void {
  plainSkirt(c, c.bb - c.couplerY, UB.dark, 0, c.xR - c.dir * (c.pr - UB.cabDoor.back));
}

/** The A-class's profile: upright all the way up, straight into the roof's arch (a sharp edge there). */
function aProfile(f: NoseFrame): THREE.Curve<THREE.Vector2> {
  const { xF, xR, bb, eavesN } = f;
  return new THREE.CubicBezierCurve(new THREE.Vector2(xF, bb), new THREE.Vector2(xF, bb).lerp(new THREE.Vector2(xR, eavesN), 1 / 3), new THREE.Vector2(xF, bb).lerp(new THREE.Vector2(xR, eavesN), 2 / 3), new THREE.Vector2(xR, eavesN));
}
function aFront(c: NoseCtx): void {
  const { bb, glass, tAtY, patch } = c;
    // The windscreen in three panes (one round each corner), the destination display above
    // it, a dark recess for the coupler at the bottom.
    const yy = (h: number) => RAIL_TOP + h;
    const creamM = mat(UBA.cream, { roughness: 0.45 });
    patch((u) => tAtY(u, yy(UBA.band[0])), (u) => tAtY(u, yy(UBA.band[1])), -1, 1, 0.006, creamM);
  const roundedPanel = (u0: number, u1: number, y0: number, y1: number, r: number, out: number, m: THREE.Material) => roundedNosePanel(c, u0, u1, y0, y1, r, out, m);
    const r = UBA.winR;
    const [w0, w1] = UBA.win.map(yy);
    roundedPanel(-UBA.screenU, UBA.screenU, w0, w1, r, 0.014, glass);
    for (const e of [-1, 1]) roundedPanel(e > 0 ? UBA.sideU[0] : -UBA.sideU[1], e > 0 ? UBA.sideU[1] : -UBA.sideU[0], w0, w1, r, 0.014, glass);
    const [du, d0, d1] = UBA.display;
    roundedPanel(-du, du, yy(d0), yy(d1), r, 0.01, mat(0x2a2e33, { roughness: 0.5 }));
    roundedPanel(-du + 0.03, du - 0.03, yy(d0) + 0.035, yy(d1) - 0.035, r - 0.03, 0.014, mat(0xe9ecee, { roughness: 0.4, emissive: 0xe9ecee, emissiveIntensity: 0.25 }));
    // The carriage lettering on it, dark, shrunk to fit its width
    const words = letterGeometry(letterFont(), stock.lettering, { capHeight: 0.6 * (d1 - d0 - 0.07), depth: 0.002, tracking: 0.08, maxWidth: Infinity });
    if (words) {
      words.computeBoundingBox();
      const bx = words.boundingBox!;
      const fit = Math.min(1, (2 * (du - 0.06) * consist.dim.width) / 2 / (bx.max.x - bx.min.x));
      words.translate(-(bx.min.x + bx.max.x) / 2, -(bx.min.y + bx.max.y) / 2, 0).scale(fit, fit, 1);
      const t = tAtY(0, yy((d0 + d1) / 2));
      const n = c.normal(t, 0);
      const m = mesh(words, mat(0x1c1f22, { roughness: 0.5 }));
      m.position.copy(c.surf(t, 0)).addScaledVector(n, 0.02);
      uprightOn(m, n);
      m.castShadow = false;
      c.g.add(m);
    }
    patch((u) => tAtY(u, bb), (u) => tAtY(u, bb + 0.3), -0.28, 0.28, 0.008, mat(0x1c1f22, { roughness: 0.7 }));
}
function aLamps(c: NoseCtx): void {
  const { g, o, surf, normal, tAtY } = c;
  for (const e of [-1, 1]) {
    // A rectangular housing each side, its outer edge where the corner's curve starts; a white
    // lamp outboard, a red one inboard
    const hw = consist.dim.width / 2;
    const u = (e * (hw - noseRound() - UBA.lampW / 2)) / hw;
    const t = tAtY(u, RAIL_TOP + UBA.lampY);
    const p = surf(t, u);
    const n = normal(t, u);
    const housing = box(UBA.lampW, 0.2, 0.05, mat(0xc9ccce, { metalness: 0.4, roughness: 0.4 }), 0, 0, 0);
    housing.position.copy(p).addScaledVector(n, 0.02);
    housing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    g.add(housing);
    // Across the face, outwards.
    const out = new THREE.Vector3(0, 1, 0).cross(n).normalize();
    if (out.z * e < 0) out.negate();
    for (const [off, kind, lit] of [[0.08, 'white', o.frontOfTrain], [-0.08, 'red', o.rearOfTrain]] as const) {
      lampOn(g, p.clone().addScaledVector(out, off).addScaledVector(n, 0.02), n, 0.065, lampMaterial(kind, lit));
    }
  }
  // A headlight on the middle, halfway between the destination display's top and the roof's
  const top = consist.dim.eaves + consist.dim.roofRise;
  const t = tAtY(0, (RAIL_TOP + UBA.display[2] + top) / 2);
  const p = surf(t, 0);
  const n = normal(t, 0);
  lampOn(g, p.clone().addScaledVector(n, 0.006), n, 0.08, mat(0x1c1f22, { roughness: 0.5 }));
  lampOn(g, p.clone().addScaledVector(n, 0.012), n, 0.06, lampMaterial('white', o.frontOfTrain));
}

/** A drawbar within each A-class unit, its two cars short-coupled with no way through: no bellows. */
export function aDrawbarsFor(): Drawbar[] {
  return consist.unitCars.flatMap((c, k) => (k < consist.unitCars.length - 1 && !c.cabRear ? [{ mesh: mesh(new THREE.BoxGeometry(0.22, 0.16, 1), mat(UBA.under, { roughness: 0.8 })), k, inA: 0.6, inB: 0.6, y: consist.dim.bodyBottom - 0.2 }] : []));
}

export const UBAHN_C2: UnitType = { ...C2_UNIT, powerSupply: 'thirdRail', nose: C2_NOSE, spec: EMU_SPECS.ubahn, form: unitRun((n) => rankedUnits(n, UBAHN_UNIT_RANK)), cabBody: () => noseRound() + 0.15, build: makeC2Car, doors: (c) => ubahnLayout(c).doors };
export const UBAHN_A: UnitType = { ...C2_UNIT, powerSupply: 'thirdRail', nose: A_NOSE, spec: EMU_SPECS.ubahna, drawbars: aDrawbarsFor, shortCoupled: true, form: unitRun((n) => rankedUnits(n, { 2: 0, 1: 1 })), cabBody: () => noseRound() + UBA.cabDoor.front + UBA.cabDoor.w + 0.15, build: makeACar, doors: (c) => aLayout(c).doors };
