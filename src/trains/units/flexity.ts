import * as THREE from 'three';
import { bias, box, flatOn, mat, mesh } from '../../util';
import { RAIL_TOP } from '../../railway';
import type { Car, CarSpec, DoorCar, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { lampMaterial, lampOn } from '../kit/parts';
import { BAND_GLASS } from '../liveries';
import { addUnitPantograph } from '../kit/pantograph';
import { addDbLogo } from '../kit/lettering';
import { UNIT_GAP, unitBody, unitRunningGear, type UnitSpec } from '../kit/units';
import { cutBelow, doorLeaves, frontDestination, sideDestination, sweptBody } from '../kit/tram';
import { gridFill, sealed } from '../kit/fill';
import { buildNose, type NoseCtx, noseDbLogo, type NoseFrame, noseRound, type NoseType, uprightOn } from '../kit/nose';

/**
 * The Flexity's nose's top behind its tip: the windscreen's 0.16 (its FX.noseShape.lip), as much
 * again as the sides come in by up to the eaves (FX.sides: 2.40 to 2.24 m, from 2.73 m up to the
 * eaves at 3.26 m), and the rounding over onto the roof (the roof's rise 0.12, tangent to that
 * curve there: see the Flexity's roofCorner).
 */
function flexityNoseDepth(): number {
  const lean = Math.atan((2.4 - 2.24) / (3.26 - 2.73));
  return 0.16 + (2.4 - 2.24) / 2 + ((0.12 / (1 - Math.sin(lean))) * Math.cos(lean));
}
/**
 * The Flexity's body, cab and cab bogie: 2.4 m wide, 3.5 m high over its roof equipment, its floor
 * 320 mm over the rails; its end bogies 4.31 m in from the noses.
 */
const FLEXITY_SPEC: UnitSpec = { dim: { bodyBottom: RAIL_TOP + 0.2, eaves: RAIL_TOP + 3.26, roofRise: 0.12 /* a flat roof, only its edges rounded: its top 3.38 m up */, planRound: 0.76 /* the nose's rounding in plan (see FX.noseShape) */, nose: flexityNoseDepth() /* the nose's top behind its tip */, jointGap: 0.36, width: 2.4 }, cabExtra: 0, endBogie: 4.31 };

/**
 * Innsbruck's Flexity tram: five sections (6.05, 6.0, 3.5, 6.0 and 6.05 m from joint to joint),
 * the cab sections and the short middle one on bogies (1.85 m wheelbase), the two between hung
 * from them; heights above the rails.
 */
const FX = {
  red: 0x9d0d30, black: 0x1b1c1e, roof: 0x8d9093, under: 0x2f3236, bellows: 0x6a6e72, glass: BAND_GLASS,
  /** Each section's length from joint to joint: a cab's, a hung one's (as long as it's left), the middle one's. */
  cab: 6.05, middle: 3.5,
  /** A hung section at its shortest: a double door with a window either side. */
  hungMin: 3.6,
  /** Its bogies' wheelbase. */
  wheelbase: 1.85,
  /**
   * The cover over each bogie (the side view): its length (centred on the bogie), bottom and top,
   * its top corners' radius and its bottom ones' (along, up); the full width (2.40 m) across.
   */
  bogieCover: { len: 2.82, bottom: 0.14, top: 0.764, rTop: 0.045, rBottom: [0.14, 0.07] },
  /** The floor (the doors' bottoms: level with the platforms); the windows (bottom, top), the driver's window's rear corners' radius (the passenger windows' and the doors' square), their black surround's width. */
  floor: 0.32, win: [1.08, 2.39], winR: 0.08, surround: 0.05,
  /** Doors: a double one's and a single one's width (their frames: the openings 1.30 and 0.65 m), their top. */
  door2: 1.42, door1: 0.77, doorTop: 2.55,
  /** How far behind the nose's tip the cab door's border is (where the sides start narrowing: see taper), the gap to things beside a door or window. */
  doorBorder: 1.9, gap: 0.15,
  /** How far the body's bottom edge rises, in a straight line from the cab door's border to the nose's tip (the side view: 0.22 m up there, 0.30 m at the tip). */
  bottomRise: 0.3 - 0.22,
  /** The destination displays (bottom, top): on the sides over a window; on the front over the windscreen, its frame (bottom, top, half-width) and the display in it. */
  dest: [2.45, 2.62],
  /** Their lettering (dot matrix: see dotMatrix). */
  destLook: { cap: 0.09, color: 0xffa31a },
  frontDest: { frame: [2.79, 3.08, 0.67], display: [2.84, 3.02, 0.62] },
  /** The front: the windscreen (bottom, top: its border 5 cm beyond), wrapping round the nose's corners onto the sides and on back along them to this far behind the tip. */
  screen: [1.26, 2.55], screenRear: 1.1,
  /**
   * The lamps on each side of the nose below the lip (height, how far out, radius): two headlights
   * and a red tail light above them, each set in facing straight ahead.
   */
  lamps: [
    { y: 0.88, z: 0.728, r: 0.056, head: true },
    { y: 0.952, z: 0.832, r: 0.056, head: true },
    { y: 1.068, z: 0.892, r: 0.06, head: false },
  ],
  /** The headlight at the top in the middle (the front view): its height, its glass's radius and its red housing's (standing out of the nose). */
  topLamp: { y: 3.23, r: 0.11, ring: 0.148 },
  /**
   * The nose: in profile upright between the lines the
   * sides curve from (see sides), the lower part's face the tip; curving back below them as the
   * sides curve in (as far back at the bottom as they are in there), and above them to the roof;
   * at `lipTop`, just below the windscreen's border, a level ledge `lip` deep back to the
   * windscreen (upright). In plan, rounded back `plan` (setback behind the tip at each
   * half-width, from the middle out) to where the sides, narrowing in a straight line from the
   * cab door's border, meet it.
   */
  noseShape: {
    lip: 0.16, lipTop: 1.2,
    plan: [[0, 0], [0.4, 0.04], [0.648, 0.12], [0.784, 0.2], [0.876, 0.28], [0.944, 0.36], [0.98, 0.44], [1.0, 0.6], [1.03, 0.76]] as [number, number][],
  },
  /**
   * The sides: upright, the full width, between the line below
   * the windows and the one above the doors; curving in from there, below to the body's bottom
   * edge (its half-width there) and above to the eaves (its half-width there).
   */
  sides: { lower: 1.11, upper: 2.73, bottom: 2.3 / 2, top: 2.24 / 2 },
};

/** The body's half-width at height y (from the rails' level): upright between the lines, curving in above and below them, each curve starting upright. */
function tramHalfWidth(y: number): number {
  const D = consist.dim;
  const { lower, upper, bottom, top } = FX.sides;
  const [y0, y1] = [RAIL_TOP + lower, RAIL_TOP + upper];
  const hw = D.width / 2;
  if (y < y0) return hw - (hw - bottom) * ((y0 - Math.max(y, D.bodyBottom)) / (y0 - D.bodyBottom)) ** 2;
  if (y > y1) return hw - (hw - top) * ((Math.min(y, D.eaves) - y1) / (D.eaves - y1)) ** 2;
  return hw;
}
/**
 * The body's bottom edge in side view towards the cab at end e (+1 its front): the line rising
 * straight from the cab door's border (FX.doorBorder behind the tip, level with the rest of the
 * bottom) by FX.bottomRise to the tip; below it the body is cut away.
 */
function bottomCut(c: UnitCar, e: number): (x: number) => number {
  const D = consist.dim;
  return (x) => D.bodyBottom + (FX.bottomRise * (FX.doorBorder - (c.len / 2 - e * x))) / FX.doorBorder;
}
/**
 * The rounding over from the sides onto the flat roof: an arc starting at the eaves along the
 * sides' curve (leaning in there by `lean` from upright), ending level, the roof's rise above
 * them; its radius, and its middle (half-width and height).
 */
function roofCorner(): { lean: number; r: number; cz: number; cy: number } {
  const D = consist.dim;
  const { upper, top } = FX.sides;
  // (the sides' slope at the eaves: see tramHalfWidth)
  const lean = Math.atan((2 * (D.width / 2 - top)) / (D.eaves - (RAIL_TOP + upper)));
  const r = D.roofRise / (1 - Math.sin(lean));
  return { lean, r, cz: tramHalfWidth(D.eaves) - r * Math.cos(lean), cy: D.eaves - r * Math.sin(lean) };
}
/** The section's half-width at height y, its roof's edges rounded over above the eaves (see roofCorner). */
function sectionHalfWidth(y: number): number {
  const D = consist.dim;
  if (y <= D.eaves) return tramHalfWidth(y);
  const { r, cz, cy } = roofCorner();
  return cz + Math.sqrt(Math.max(0, r * r - (Math.min(y, D.eaves + D.roofRise) - cy) ** 2));
}
/** How far the nose's profile is behind its tip at height y (see FX.noseShape). */
function noseSetback(y: number): number {
  const D = consist.dim;
  const { lip, lipTop } = FX.noseShape;
  const { bottom, top } = FX.sides;
  const hw = D.width / 2;
  const [y0, y1] = [RAIL_TOP + FX.sides.lower, RAIL_TOP + FX.sides.upper];
  const lt = RAIL_TOP + lipTop;
  if (y < y0) return (hw - bottom) * ((y0 - Math.max(y, D.bodyBottom)) / (y0 - D.bodyBottom)) ** 2;
  if (y < lt) return 0;
  if (y <= y1) return lip;
  // (back from the windscreen as the sides come in, by the eaves as far as they are in there)
  return lip + (hw - top) * ((Math.min(y, D.eaves) - y1) / (D.eaves - y1)) ** 2;
}
/**
 * The plan's rounding: how far back (behind the tip) at half-width z, up to the rounding's depth
 * where the sides meet it. A smooth curve through the measured points (straight lines between them
 * would crease the surface at each, and it would shade in stripes): monotone cubic (Fritsch–Carlson,
 * so it never bulges past them), level at the middle, and at its end running on along the sides as
 * they narrow (see taper), so the two meet without a crease.
 */
/** The plan's slope at each of its points, for planSetback: level at the middle, at its last point on towards the door's border, between them the harmonic mean of the two sides' (level at a turn). */
const PLAN_SLOPES = (() => {
  const pts = FX.noseShape.plan;
  const n = pts.length;
  const d = pts.slice(1).map(([z1, s1], k) => (s1 - pts[k][1]) / (z1 - pts[k][0]));
  const [zc, sc] = pts[n - 1];
  const along = (FX.doorBorder - sc) / (FLEXITY_SPEC.dim.width / 2 - zc);
  return pts.map((_, k) => (k === 0 ? 0 : k === n - 1 ? along : d[k - 1] * d[k] <= 0 ? 0 : (2 * d[k - 1] * d[k]) / (d[k - 1] + d[k])));
})();
function planSetback(z: number): number {
  const pts = FX.noseShape.plan;
  const n = pts.length;
  const zz = Math.min(Math.max(z, 0), pts[n - 1][0]);
  const m = PLAN_SLOPES;
  const i = Math.min(n - 2, Math.max(0, pts.findIndex(([hw]) => hw >= zz) - 1));
  const [[z0, s0], [z1, s1]] = [pts[i], pts[i + 1]];
  const h = z1 - z0;
  const t = (zz - z0) / h;
  return s0 * (2 * t ** 3 - 3 * t ** 2 + 1) + h * m[i] * (t ** 3 - 2 * t ** 2 + t) + s1 * (-2 * t ** 3 + 3 * t ** 2) + h * m[i + 1] * (t ** 3 - t ** 2);
}
/** How narrow the body is, s behind a cab's tip, against its full width: narrowing in a straight line from the cab door's border to where the plan's rounding takes over. */
function taper(s: number): number {
  const D = consist.dim;
  const pts = FX.noseShape.plan;
  const [zc, sc] = pts[pts.length - 1];
  const door = FX.doorBorder;
  const hw = D.width / 2;
  return s >= door ? 1 : (zc + ((hw - zc) * (Math.max(s, sc) - sc)) / (door - sc)) / hw;
}
/** A tram's sections for one of length L: five, or (shorter) three, or one, its cabs at each end; the pantograph on the middle one. */
function tramSections(L: number): CarSpec[] {
  const section = (len: number, o: Partial<CarSpec> = {}): CarSpec => ({ len, cabFront: false, cabRear: false, pantoFront: null, pantoRear: null, ...o });
  const front = section(FX.cab, { cabFront: true });
  const rear = section(FX.cab, { cabRear: true });
  const hung5 = (L - 2 * FX.cab - FX.middle) / 2;
  if (hung5 >= FX.hungMin) return [front, section(hung5, { hung: true }), section(FX.middle, { pantoFront: 'raised' }), section(hung5, { hung: true }), rear];
  const hung3 = L - 2 * FX.cab;
  if (hung3 >= FX.hungMin) return [front, section(hung3, { hung: true, pantoFront: 'raised' }), rear];
  return [section(L, { cabFront: true, cabRear: true, pantoFront: 'raised' })];
}

/** A section's doors (centre, width) and windows (centre, width), and where its side destination display goes (over which window, if any). */
function tramLayout(c: { len: number; cabFront: boolean; cabRear: boolean; hung?: boolean }, index: number): { doors: { x: number; w: number }[]; windows: { x: number; w: number }[]; dest: number | null } {
  const [xa, xb] = unitBody(c);
  const { gap, door1, door2 } = FX;
  // (the driver's area: from the body's end at the nose's top back to the cab door's border)
  const cabLen = FX.doorBorder - consist.dim.nose;
  const doors: { x: number; w: number }[] = [];
  // (a run of windows filling a ... b, one or (long) two, their borders meeting between them)
  const fill = (a: number, b: number) => {
    const span = b - a - 2 * gap;
    if (span < 0.5) return [];
    if (span < 2.4) return [{ x: (a + b) / 2, w: span }];
    const w = (span - 2 * FX.surround) / 2;
    return [{ x: a + gap + w / 2, w }, { x: b - gap - w / 2, w }];
  };
  // (at a cab: its driver's area, then a single door)
  const a = c.cabRear ? xa + cabLen + door1 : xa;
  const b = c.cabFront ? xb - cabLen - door1 : xb;
  if (c.cabRear) doors.push({ x: xa + cabLen + door1 / 2, w: door1 });
  if (c.cabFront) doors.push({ x: xb - cabLen - door1 / 2, w: door1 });
  // (a hung section: a double door in the middle, a window either side; a tram of one section
  // only its single doors)
  if (c.hung) {
    const m = (a + b) / 2;
    doors.push({ x: m, w: door2 });
    const windows = [...fill(a, m - door2 / 2), ...fill(m + door2 / 2, b)];
    // (the destination display over the window towards the nearer cab: ahead of the door on the
    // hung section just behind the front one, behind it on the other)
    const ahead = !!consist.unitCars[index - 1]?.cabFront;
    const dest = (ahead ? windows[windows.length - 1] : windows[0])?.x ?? null;
    return { doors, windows, dest };
  }
  return { doors, windows: fill(a, b), dest: null };
}

/** A w × h rectangle about its middle, its two corners on side `back` (−1: towards −x) rounded to r. */
function rearRounded(w: number, h: number, r: number, back: number): THREE.Shape {
  const [x0, x1] = back < 0 ? [-w / 2, w / 2] : [w / 2, -w / 2];
  const s = new THREE.Shape();
  s.moveTo(x1, -h / 2);
  s.lineTo(x1, h / 2);
  s.lineTo(x0 - Math.sign(x0) * r, h / 2);
  s.quadraticCurveTo(x0, h / 2, x0, h / 2 - r);
  s.lineTo(x0, -h / 2 + r);
  s.quadraticCurveTo(x0, -h / 2, x0 - Math.sign(x0) * r, -h / 2);
  s.closePath();
  return s;
}
/** Where a section's bogie is: a cab section's 4.31 m in from its nose, the middle one's (or a lone section's axles) in its middle; a hung one has none. */
function tramBogieX(c: { len: number; cabFront: boolean; cabRear: boolean; hung?: boolean }): number | null {
  if (c.hung) return null;
  return c.cabFront && !c.cabRear ? c.len / 2 - consist.endBogie : c.cabRear && !c.cabFront ? -(c.len / 2 - consist.endBogie) : 0;
}
/** Height h above the rails. */
const yAt = (h: number) => RAIL_TOP + h;
/** A section as its parts are built on it: its group, materials, layout and how its body narrows and rises towards its cabs. */
interface TramCar {
  c: UnitCar;
  g: THREE.Group;
  onSide: ReturnType<typeof flatOn>;
  red: THREE.Material;
  black: THREE.Material;
  glass: THREE.Material;
  stepMat: THREE.Material;
  L: ReturnType<typeof tramLayout>;
  /** How narrow the body is at x along the section (towards either cab: see taper). */
  narrowAt: (x: number) => number;
  /** How far x along the section is behind the nearer cab's tip (Infinity with none). */
  behindTip: (x: number) => number;
}
/** A section's cab ends: +1 its front, −1 its rear. */
const cabEnds = (c: UnitCar) => [...(c.cabFront ? [1] : []), ...(c.cabRear ? [-1] : [])];

/** A section of the tram: its body, windows and doors, its destination display and logo, its cab noses and its bogies. */
function makeTramCar(c: UnitCar, index: number): Car {
  const D = consist.dim;
  const g = new THREE.Group();
  const onSide = flatOn(g, D.width / 2);
  const red = mat(FX.red, { roughness: 0.4 });
  const black = mat(FX.black, { roughness: 0.5, ...bias(3) });
  const glass = mat(FX.glass, { roughness: 0.15, metalness: 0.3, ...bias(4) });
  const stepMat = mat(0x9ea3a8, { roughness: 0.45, metalness: 0.4 });
  const narrowAt = (x: number) => Math.min(c.cabFront ? taper(c.len / 2 - x) : 1, c.cabRear ? taper(c.len / 2 + x) : 1);
  const behindTip = (x: number) => Math.min(c.cabFront ? c.len / 2 - x : Infinity, c.cabRear ? c.len / 2 + x : Infinity);
  const k: TramCar = { c, g, onSide, red, black, glass, stepMat, L: tramLayout(c, index), narrowAt, behindTip };
  tramBody(k);
  for (const side of [-1, 1]) {
    tramWindows(k, side);
    tramDoors(k, side);
    for (const e of cabEnds(c)) tramScreenSide(k, side, e);
  }
  tramSideDest(k);
  tramLogos(k);
  // The pantograph on the middle section's flat roof (raised whichever way the tram runs)
  if (c.pantoFront) addUnitPantograph(g, 0, -1, c.pantoFront === 'raised', D.eaves + D.roofRise);
  for (const e of cabEnds(c)) tramNose(k, e, e > 0 ? index === 0 : false, e < 0 ? lastOfTrain(index) : false);
  tramBogieCover(k);
  return unitRunningGear(g, c, mat(FX.under, { roughness: 0.8 }));
}

/**
 * The body: its section (the sides curving in above and below the upright middle, see
 * tramHalfWidth; the roof's edges rounding over above the eaves, as the noses' do) swept from end
 * to end, narrowed and its bottom cut rising towards a cab (see bottomCut).
 */
function tramBody(k: TramCar): void {
  const { c, g } = k;
  const D = consist.dim;
  const [xa, xb] = unitBody(c);
  const { lean, r, cz, cy } = roofCorner();
  const n = 32;
  const right = Array.from({ length: n + 1 }, (_, i) => D.bodyBottom + ((D.eaves - D.bodyBottom) * i) / n).map((yy) => new THREE.Vector2(tramHalfWidth(yy), yy));
  // (down the left side from the eaves, across the bottom, up the right side)
  const s = new THREE.Shape([...right.map((p) => new THREE.Vector2(-p.x, p.y)).reverse(), ...right]);
  s.absarc(cz, cy, r, lean, Math.PI / 2, false);
  s.lineTo(-cz, D.eaves + D.roofRise);
  s.absarc(-cz, cy, r, Math.PI / 2, Math.PI - lean, false);
  s.closePath();
  // (in pieces: at a cab narrowing from its door's border, see taper, to where the nose's rounding
  // in plan takes over, behind its profile's top)
  const door = FX.doorBorder;
  // (a little into the nose's flanks, so no crack shows where they meet)
  const OVERLAP = 0.005;
  const ba = c.cabRear ? -c.len / 2 + D.nose + noseRound() - OVERLAP : xa;
  const bb2 = c.cabFront ? c.len / 2 - D.nose - noseRound() + OVERLAP : xb;
  const cuts = [ba, ...(c.cabRear ? [-c.len / 2 + door] : []), ...(c.cabFront ? [c.len / 2 - door] : []), bb2].filter((x) => x >= ba && x <= bb2).sort((u, v) => u - v);
  // (cut at each cab along its rising bottom edge: a cut below the bottom elsewhere takes nothing)
  const bg = new THREE.Group();
  sweptBody(bg, s, cuts, { topHw: cz, narrowAt: k.narrowAt, steps: () => 1, body: k.red, roof: mat(FX.roof, { roughness: 0.6 }) });
  for (const e of cabEnds(c)) cutBelow(bg, bottomCut(c, e), k.red);
  g.add(bg);
}

/** A flat panel on the sides (as onSide), bent to the body's curve where it reaches above or below the upright part. */
function tramOnBody(k: TramCar, w: number, h: number, m: THREE.Material, x: number, yc: number, side: number, out: number): void {
  const geo = new THREE.PlaneGeometry(w, h, 1, 16);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, tramHalfWidth(yc + p.getY(i)) - consist.dim.width / 2);
  k.onSide(geo, m, x, yc, side, out);
}

/** The windows on a side: each in its black surround, square-cornered. */
function tramWindows(k: TramCar, side: number): void {
  const [w0, w1] = FX.win.map(yAt);
  for (const w of k.L.windows) {
    k.onSide(new THREE.PlaneGeometry(w.w + 2 * FX.surround, w1 - w0 + 2 * FX.surround), k.black, w.x, (w0 + w1) / 2, side, 0.008);
    k.onSide(new THREE.PlaneGeometry(w.w, w1 - w0), k.glass, w.x, (w0 + w1) / 2, side, 0.014);
  }
}

/**
 * The doors on a side: black frames, a glazed leaf (or two) in each; a step along each one's
 * bottom, its top level with the floor, out from the side (curving in there) to the body's full
 * width, the door's width at the side, its ends cut back at 45° out from there.
 */
function tramDoors(k: TramCar, side: number): void {
  const hw = consist.dim.width / 2;
  for (const d of k.L.doors) {
    const [d0, d1] = [yAt(FX.floor), yAt(FX.doorTop)];
    const [stepH, inner] = [0.04, tramHalfWidth(d0 - 0.04) - 0.02];
    const out = hw - inner;
    const plan = new THREE.Shape([new THREE.Vector2(d.x - d.w / 2, side * inner), new THREE.Vector2(d.x + d.w / 2, side * inner), new THREE.Vector2(d.x + d.w / 2 - out, side * hw), new THREE.Vector2(d.x - d.w / 2 + out, side * hw)]);
    // (the plan's y across, the depth down from the floor)
    k.g.add(mesh(new THREE.ExtrudeGeometry(plan, { depth: stepH, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, d0, 0), k.stepMat));
    tramOnBody(k, d.w, d1 - d0, k.black, d.x, (d0 + d1) / 2, side, 0.008);
    for (const leaf of doorLeaves(d.x, d.w, d.w > 1 ? 2 : 1)) tramOnBody(k, leaf.w - 0.1, d1 - d0 - 0.4, k.glass, leaf.x, (d0 + d1) / 2 + 0.08, side, 0.014);
  }
}

/**
 * The windscreen carried on round the corner of the nose at end e onto a side, back from where the
 * nose meets it (its upright part: see noseSetback) to FX.screenRear behind the tip: its rear
 * corners rounded, its front meeting the nose's (see tramFront); on the narrowing side.
 */
function tramScreenSide(k: TramCar, side: number, e: number): void {
  const { c } = k;
  const hw = consist.dim.width / 2;
  const [s0, s1] = FX.screen.map(yAt);
  const sFront = noseSetback((s0 + s1) / 2) + noseRound();
  const len = FX.screenRear - sFront;
  const front = e * (c.len / 2 - sFront);
  // (standing out square to the narrowing side, as the nose's windscreen does from its surface, so
  // the two meet edge to edge: see planSetback; the side's lean from the car's length)
  const pts = FX.noseShape.plan;
  const lean = Math.atan((hw - pts[pts.length - 1][0]) / (FX.doorBorder - pts[pts.length - 1][1]));
  // (rounded on its rear side as it ends up: onSide turns the far side's round, mirroring it)
  const back = side > 0 ? -e : e;
  for (const [grow, m, out] of [
    [FX.surround, k.black, SCREEN_OUT.border],
    [0, k.glass, SCREEN_OUT.glass],
  ] as const) {
    const [w, h] = [len + grow, s1 - s0 + 2 * grow];
    const xc = front - (e * (len + grow)) / 2;
    const geo = new THREE.ShapeGeometry(rearRounded(w, h, FX.winR + grow, back), 6);
    // (held to the narrowing side: each point in as far as the body there; x as it ends up)
    const pp = geo.attributes.position;
    for (let i = 0; i < pp.count; i++) {
      const x = xc + (side > 0 ? pp.getX(i) : -pp.getX(i));
      // (onSide stands it `out` along z: instead out along the side's normal, forward and out)
      pp.setXYZ(i, pp.getX(i) + (side > 0 ? 1 : -1) * e * out * Math.sin(lean), pp.getY(i), tramHalfWidth((s0 + s1) / 2 + pp.getY(i)) * k.narrowAt(x) - hw + out * (Math.cos(lean) - 1));
    }
    k.onSide(geo, m, xc, (s0 + s1) / 2, side, out);
  }
}

/** The side destination display: a black panel over its window, the lettering lit amber. */
function tramSideDest(k: TramCar): void {
  const { L } = k;
  if (L.dest === null) return;
  const win = L.windows.find((w) => w.x === L.dest)!;
  const [e0, e1] = FX.dest.map(yAt);
  const at = { x: win.x, w: win.w, y0: e0, y1: e1, margin: 0.1, z: consist.dim.width / 2 + 0.014 };
  sideDestination(k.g, FX.destLook, FX.black, at, (outline, m, side) => k.onSide(new THREE.ShapeGeometry(outline, 4), m, win.x, (e0 + e1) / 2, side, 0.01));
}

/** The operator's logo just ahead of the door nearest each driver, below the windows: on the narrowing side, as far in as the body there, square to it. */
function tramLogos(k: TramCar): void {
  for (const e of cabEnds(k.c)) {
    const door = k.L.doors.find((d) => d.w < 1 && Math.sign(d.x) === e);
    if (!door) continue;
    const x = door.x + e * (door.w / 2 + 0.3);
    const ly = yAt(0.72);
    const z = tramHalfWidth(ly) * k.narrowAt(x);
    const dz = (tramHalfWidth(ly) * (k.narrowAt(x + 0.01) - k.narrowAt(x - 0.01))) / 0.02;
    for (const side of [1, -1]) addDbLogo(k.g, new THREE.Vector3(x, ly, side * (z + 0.008)), new THREE.Vector3(-dz, 0, side).normalize(), 0.22, 0.5, true);
  }
}

/** The nose at end e, cut along the body's bottom edge where it rises towards the tip (see bottomCut). */
function tramNose(k: TramCar, e: number, frontOfTrain: boolean, rearOfTrain: boolean): void {
  const ng = new THREE.Group();
  buildNose(ng, e, k.c.len / 2, { frontOfTrain, rearOfTrain, bogieIn: consist.endBogie });
  cutBelow(ng, bottomCut(k.c, e), k.red);
  k.g.add(ng);
}

/** The cover over the section's bogie (a hung section has none): its faces red, its edges all round, across the width, black as the windows' borders. */
function tramBogieCover(k: TramCar): void {
  const bx = tramBogieX(k.c);
  if (bx === null) return;
  const W = consist.dim.width;
  const { bottom, top, rTop, rBottom } = FX.bogieCover;
  // (shortened, if need be, to stay the usual gap clear of the doors either side)
  const room = Math.min(...k.L.doors.map((d) => Math.abs(d.x - bx) - d.w / 2 - FX.gap));
  const len = Math.min(FX.bogieCover.len, 2 * room);
  const [ra, rb] = rBottom.map((r) => Math.min(r, len / 4));
  /** Its outline, `inset` in all round (its corners' radii less as much, down to sharp). */
  const outline = <T extends THREE.Path>(path: T, inset: number): T => {
    const [y0, y1, hl] = [yAt(bottom) + inset, yAt(top) - inset, len / 2 - inset];
    const [a, b, r] = [Math.max(ra - inset, 1e-4), Math.max(rb - inset, 1e-4), Math.max(rTop - inset, 1e-4)];
    path.moveTo(-hl + a, y0);
    path.lineTo(hl - a, y0);
    path.absellipse(hl - a, y0 + b, a, b, -Math.PI / 2, 0, false);
    path.lineTo(hl, y1 - r);
    path.absarc(hl - r, y1 - r, r, 0, Math.PI / 2, false);
    path.lineTo(-hl + r, y1);
    path.absarc(-hl + r, y1 - r, r, Math.PI / 2, Math.PI, false);
    path.lineTo(-hl, y0 + b);
    path.absellipse(-hl + a, y0 + b, a, b, Math.PI, (3 * Math.PI) / 2, false);
    return path;
  };
  const geo = new THREE.ExtrudeGeometry(outline(new THREE.Shape(), 0), { depth: W, bevelEnabled: false, curveSegments: 8 }).translate(bx, 0, -W / 2);
  const cover = new THREE.Mesh(geo, [k.red, mat(FX.black, { roughness: 0.5 })]);
  cover.castShadow = true;
  k.g.add(cover);
}

/** Its profile down the middle (see noseSetback): up from the bottom, every 2 cm, to the roof's front. */
function tramProfile(f: NoseFrame): THREE.Curve<THREE.Vector2> {
  const { xF, bb, eavesN, dir } = f;
  const n = Math.ceil((eavesN - bb) / 0.02);
  const ys = Array.from({ length: n + 1 }, (_, i) => bb + ((eavesN - bb) * i) / n);
  const pts = ys.map((yy) => new THREE.Vector2(xF - dir * noseSetback(yy), yy));
  // (the ledge level: its front and back edge at the one height)
  const lt = RAIL_TOP + FX.noseShape.lipTop;
  const k = ys.findIndex((yy) => yy >= lt);
  pts.splice(k, 0, new THREE.Vector2(xF, lt), new THREE.Vector2(xF - dir * FX.noseShape.lip, lt + 1e-4));
  // (over the top, rounded over onto the roof as the roof's edges are, from along the profile's
  // curve there: see roofCorner, its lean the same as the sides')
  const { lean, r } = roofCorner();
  const sE = noseSetback(eavesN);
  for (let i = 1; i <= 16; i++) {
    const a = lean + (Math.PI / 2 - lean) * (i / 16);
    pts.push(new THREE.Vector2(xF - dir * (sE + r * (Math.cos(lean) - Math.cos(a))), eavesN + r * (Math.sin(a) - Math.sin(lean))));
  }
  const path = new THREE.CurvePath<THREE.Vector2>();
  for (let i = 1; i < pts.length; i++) path.add(new THREE.LineCurve(pts[i - 1], pts[i]));
  return path;
}
/** (t, u) where the nose's surface is at height y and z across (each height's points spread across its half-width there: see tramNoseHalfWidth). */
function noseAt(c: NoseCtx, y: number, z: number): [number, number] {
  const u = THREE.MathUtils.clamp(z / tramNoseHalfWidth(y), -1, 1);
  return [c.tAtY(u, y), u];
}
/** How far forward (along the nose's direction) its surface is at height y, z across. */
function noseFront(c: NoseCtx, y: number, z: number): number {
  const [t, u] = noseAt(c, y, z);
  return c.dir * c.surf(t, u).x;
}
/** The nose's surface's grid, laid out flat (see tramSurface). */
const NOSE_CELL = 0.08;
/** The lamps' sides, round: their walls' and the holes they're set in. */
const LAMP_SIDES = 32;
/** The front destination display's flat plate: its outline (frame: see FX.frontDest), set in as far as its top corners are (where it meets the nose's surface). */
function frontPlate(c: NoseCtx): { y0: number; y1: number; z: number; face: number } {
  const [y0, y1, z] = FX.frontDest.frame;
  return { y0: RAIL_TOP + y0, y1: RAIL_TOP + y1, z, face: noseFront(c, RAIL_TOP + y1, z) };
}
/**
 * The nose's surface, in place of the kit's one piece: below the lip, the lip's ledge and above
 * it each a grid of its own, so the ledge's edges are sharp; the lower one open where the lamps
 * are set in, its points near their edges moved onto them so the holes are round.
 */
function tramSurface(c: NoseCtx): { roofCut: (z: number) => number } {
  const { g, body, surf, normal, tAtY } = c;
  const lt = RAIL_TOP + FX.noseShape.lipTop;
  // (the ledge: t from its front edge, at the lip's height, to its back edge just above)
  const tA = (u: number) => tAtY(u, lt);
  const tB = (u: number) => tAtY(u, lt + 1e-4);
  // Each part laid out flat as (x, height), x across by asin(u) (so its points crowd towards the
  // sides, where the nose wraps round onto the flanks), filled on a grid and carried onto the surface
  const HW = consist.dim.width / 2;
  const xOf = (u: number) => Math.asin(THREE.MathUtils.clamp(u, -1, 1)) * HW;
  const uOf = (x: number) => Math.sin(THREE.MathUtils.clamp(x / HW, -Math.PI / 2, Math.PI / 2));
  const at = (y: number, z: number) => new THREE.Vector2(xOf(noseAt(c, y, z)[1]), y);
  // (the grid's columns, and each side's edge: the ledge's points lie on them, matching its neighbours')
  const edge = (Math.PI / 2) * HW;
  const xs = [-edge, ...Array.from({ length: 2 * Math.ceil(edge / NOSE_CELL) - 1 }, (_, i) => (i + 1 - Math.ceil(edge / NOSE_CELL)) * NOSE_CELL).filter((x) => Math.abs(x) < edge - 1e-6), edge];
  // The holes: each lamp's ring (as its walls' are), and the destination plate's outline
  const ring = (y: number, z: number, r: number) =>
    Array.from({ length: LAMP_SIDES }, (_, k) => {
      const a = (2 * Math.PI * k) / LAMP_SIDES;
      return at(y + r * Math.sin(a), z + r * Math.cos(a));
    });
  const lamps = FX.lamps.flatMap((l) => [1, -1].map((side) => ring(RAIL_TOP + l.y, side * l.z, l.r)));
  const plate = frontPlate(c);
  const plateEdge = (n: number) => Array.from({ length: n + 1 }, (_, k) => plate.y0 + ((plate.y1 - plate.y0) * k) / n);
  const plateHole = [...plateEdge(8).map((y) => at(y, plate.z)), ...plateEdge(8).reverse().map((y) => at(y, -plate.z))];
  /** The part from t0 to t1 (each at u), less `holes`: as a mesh. */
  const part = (t0: (u: number) => number, t1: (u: number) => number, holes: THREE.Vector2[][]) => {
    const outline = [...xs.map((x) => new THREE.Vector2(x, surf(t0(uOf(x)), uOf(x)).y)), ...[...xs].reverse().map((x) => new THREE.Vector2(x, surf(t1(uOf(x)), uOf(x)).y))];
    const flat = new THREE.Float32BufferAttribute(gridFill(outline, holes, NOSE_CELL), 3);
    const pos: number[] = [];
    const nrm: number[] = [];
    const idx: number[] = [];
    // (each point worked out once: its triangles' corners share it; and the part's ends at each x)
    const done = new Map<string, number>();
    const ends = new Map<number, [number, number, number]>();
    const endsAt = (x: number) => {
      let e = ends.get(x);
      if (!e) {
        const u = uOf(x);
        ends.set(x, (e = [u, t0(u), t1(u)]));
      }
      return e;
    };
    const put = (q: THREE.Vector2) => {
      const k = `${q.x} ${q.y}`;
      let i = done.get(k);
      if (i === undefined) {
        const [u, a, b] = endsAt(q.x);
        const t = THREE.MathUtils.clamp(tAtY(u, q.y), a, b);
        const p = surf(t, u);
        // (the normal from just inside the part, not across its sharp edge)
        const n = normal(THREE.MathUtils.clamp(t, a + (b - a) * 0.01, b - (b - a) * 0.01), u);
        i = pos.length / 3;
        pos.push(p.x, p.y, p.z);
        nrm.push(n.x, n.y, n.z);
        done.set(k, i);
      }
      idx.push(i);
    };
    for (const tri of sealed(flat)) tri.forEach(put);
    partMesh(pos, nrm, idx);
  };
  /** A mesh of the points, normals and triangles given, its triangles wound to face out along the normals (mirrored at a rear cab). */
  const partMesh = (pos: number[], nrm: number[], idx: number[]) => {
    const v = (k: number) => new THREE.Vector3(pos[3 * k], pos[3 * k + 1], pos[3 * k + 2]);
    let facing = 0;
    for (let f = 0; f < idx.length; f += 3) {
      const [a, b, d] = [idx[f], idx[f + 1], idx[f + 2]];
      const fn = v(b).sub(v(a)).cross(v(d).sub(v(a)));
      facing += fn.x * nrm[3 * a] + fn.y * nrm[3 * a + 1] + fn.z * nrm[3 * a + 2];
    }
    if (facing < 0) for (let f = 0; f < idx.length; f += 3) [idx[f + 1], idx[f + 2]] = [idx[f + 2], idx[f + 1]];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setIndex(idx);
    g.add(mesh(geo, body));
  };
  part(() => 0, tA, lamps);
  // The ledge: a strip from its front edge to its back, its points on the grid's columns
  {
    const pos: number[] = [];
    const nrm: number[] = [];
    const idx: number[] = [];
    xs.forEach((x, j) => {
      const u = uOf(x);
      const [a, b] = [tA(u), tB(u)];
      for (const t of [a, b]) {
        const p = surf(t, u);
        const n = normal(a + (b - a) / 2, u);
        pos.push(p.x, p.y, p.z);
        nrm.push(n.x, n.y, n.z);
      }
      if (j > 0) idx.push(2 * j - 2, 2 * j - 1, 2 * j, 2 * j - 1, 2 * j + 1, 2 * j);
    });
    partMesh(pos, nrm, idx);
  }
  part(tB, () => 1, [plateHole]);
  // The roof over the nose: grey as the body's, as thick (on it, level with its top), from the top
  // of the nose's rounding (round in plan) back to the body's roof (a little under it)
  {
    const N = 80;
    const T = 0.01;
    const back = c.xF - c.dir * (consist.dim.nose + noseRound() + 0.005);
    const pos: number[] = [];
    const quad = (a: THREE.Vector3, b: THREE.Vector3, e: THREE.Vector3, f: THREE.Vector3, facing: THREE.Vector3) => {
      const flip = b.clone().sub(a).cross(e.clone().sub(a)).dot(facing) < 0;
      for (const v of flip ? [a, e, b, a, f, e] : [a, b, e, a, e, f]) pos.push(v.x, v.y, v.z);
    };
    const front = Array.from({ length: N + 1 }, (_, j) => surf(1, -1 + (2 * j) / N));
    const y0 = front[0].y;
    const inside = new THREE.Vector3(back + c.dir * 0.01, y0, 0);
    const at = (q: THREE.Vector3, y: number) => new THREE.Vector3(q.x, y, q.z);
    const up = new THREE.Vector3(0, 1, 0);
    // (its top, strips from the front back)
    for (let j = 0; j < N; j++) {
      const [q0, q1] = [front[j], front[j + 1]];
      quad(at(q0, y0 + T), at(q1, y0 + T), new THREE.Vector3(back, y0 + T, q1.z), new THREE.Vector3(back, y0 + T, q0.z), up);
    }
    // (its edge: round the front, and along each side back to the body)
    const outline = [new THREE.Vector3(back, y0, front[0].z), ...front, new THREE.Vector3(back, y0, front[N].z)];
    for (let j = 0; j + 1 < outline.length; j++) {
      const [q0, q1] = [outline[j], outline[j + 1]];
      const out = q0.clone().add(q1).multiplyScalar(0.5).sub(inside).setY(0);
      quad(at(q0, y0), at(q1, y0), at(q1, y0 + T), at(q0, y0 + T), out);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    const roof = mesh(geo, mat(FX.roof, { roughness: 0.6 }));
    // (casting no shadow: it would only fall on itself, speckled)
    roof.castShadow = false;
    g.add(roof);
  }
  return { roofCut: () => 0 };
}
/**
 * The lamps (see FX.lamps), set into the nose: each facing straight ahead, set back as far as just
 * touches the nose's curve (its face where the surface round its outline is furthest back), black
 * inside from there out to the surface. The top one stands out of it instead, in a red housing
 * whose face is as far forward as the surface round its outline is.
 */
function tramLamps(c: NoseCtx): void {
  const { g, o, dir } = c;
  const black = mat(FX.black, { roughness: 0.5, side: THREE.DoubleSide });
  const ahead = new THREE.Vector3(dir, 0, 0);
  const K = LAMP_SIDES;
  const red = mat(FX.red, { roughness: 0.4, side: THREE.DoubleSide });
  /** A lamp at height ly, z across (signed), radius r set in (or standing out): its glass `lens` across, in a ring of the walls' colour. */
  const inset = (ly: number, z0: number, r: number, lens: number, m: THREE.Material, out = false) => {
    const walls0 = out ? red : black;
    const ring = Array.from({ length: K + 1 }, (_, k) => {
      const a = (2 * Math.PI * k) / K;
      const [yy, z] = [ly + r * Math.sin(a), z0 + r * Math.cos(a)];
      return { y: yy, z, front: noseFront(c, yy, z) };
    });
    const face = (out ? Math.max : Math.min)(...ring.map((q) => q.front));
    // (its walls: from its face to the nose's surface, all round)
    const pos: number[] = [];
    for (let k = 1; k <= K; k++) for (const q of [ring[k - 1], ring[k]]) pos.push(dir * face, q.y, q.z, dir * q.front, q.y, q.z);
    const idx: number[] = [];
    for (let k = 0; k < K; k++) idx.push(4 * k, 4 * k + 1, 4 * k + 2, 4 * k + 1, 4 * k + 3, 4 * k + 2);
    const walls = new THREE.BufferGeometry();
    walls.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    walls.setIndex(idx);
    walls.computeVertexNormals();
    const wm = mesh(walls, walls0);
    wm.castShadow = false;
    g.add(wm);
    // (a ring round a smaller glass, just behind the glass's face)
    if (lens < r) {
      const disc = mesh(new THREE.CircleGeometry(r, K), walls0, dir * (face - (out ? 0 : 0.01)), ly, z0);
      disc.rotation.y = (dir * Math.PI) / 2;
      disc.castShadow = false;
      g.add(disc);
    }
    // (the lamp's face at that: lampOn stands its middle 3 cm out, 5 cm thick)
    lampOn(g, new THREE.Vector3(dir * (face - 0.055 + (out ? 0.004 : 0)), ly, z0), ahead, lens, m);
  };
  for (const side of [-1, 1]) for (const l of FX.lamps) inset(RAIL_TOP + l.y, side * l.z, l.r, l.r, l.head ? lampMaterial('white', o.frontOfTrain) : lampMaterial('red', o.rearOfTrain));
  const { y, r, ring } = FX.topLamp;
  inset(RAIL_TOP + y, 0, ring, r, lampMaterial('white', o.frontOfTrain), true);
}
/** The front: a large windscreen in a black border, the destination display over it. */
function tramFront(c: NoseCtx): void {
  const { g, tAtY, patch } = c;
  const glass = mat(FX.glass, { roughness: 0.15, metalness: 0.2, ...bias(4) });
  const y = (h: number) => RAIL_TOP + h;
  const blackM = mat(FX.black, { roughness: 0.45 });
  // (all the way round to the sides, where it carries on along them: see makeTramCar)
  const [s0, s1] = FX.screen;
  patch((u) => tAtY(u, y(s0) - FX.surround), (u) => tAtY(u, y(s1) + FX.surround), -1, 1, SCREEN_OUT.border, blackM);
  patch((u) => tAtY(u, y(s0)), (u) => tAtY(u, y(s1)), -1, 1, SCREEN_OUT.glass, glass);
  // The destination display set in on a flat upright plate, as far in as its top corners are on
  // the surface; black walls from its outline out to the surface all round
  const { dir } = c;
  const plate = frontPlate(c);
  const black2 = mat(FX.black, { roughness: 0.45, side: THREE.DoubleSide });
  const outline: [number, number][] = [];
  const along = (a: [number, number], b: [number, number]) => {
    const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.02));
    for (let i = 0; i < n; i++) outline.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
  };
  const corners: [number, number][] = [[plate.y0, -plate.z], [plate.y0, plate.z], [plate.y1, plate.z], [plate.y1, -plate.z]];
  corners.forEach((q, i) => along(q, corners[(i + 1) % 4]));
  outline.push(outline[0]);
  const pos: number[] = [];
  for (const [yy, z] of outline) pos.push(dir * plate.face, yy, z, dir * noseFront(c, yy, z), yy, z);
  const idx: number[] = [];
  for (let k = 0; k + 1 < outline.length; k++) idx.push(2 * k, 2 * k + 1, 2 * k + 2, 2 * k + 1, 2 * k + 3, 2 * k + 2);
  const walls = new THREE.BufferGeometry();
  walls.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  walls.setIndex(idx);
  walls.computeVertexNormals();
  g.add(mesh(walls, black2));
  // (the plate, the display on it and the lettering on that, each facing straight ahead)
  const ahead = new THREE.Vector3(dir, 0, 0);
  const flat = (geo: THREE.BufferGeometry, m: THREE.Material, out: number, yy: number) => {
    const mm = mesh(geo, m, dir * (plate.face + out), yy, 0);
    uprightOn(mm, ahead);
    mm.castShadow = false;
    g.add(mm);
  };
  const { display } = FX.frontDest;
  const [e0, e1, ez] = [y(display[0]), y(display[1]), display[2]];
  flat(new THREE.PlaneGeometry(2 * plate.z, plate.y1 - plate.y0), blackM, 0, (plate.y0 + plate.y1) / 2);
  flat(new THREE.PlaneGeometry(2 * ez, e1 - e0), mat(0x0d0e0f, { roughness: 0.3 }), 0.002, (e0 + e1) / 2);
  // (the destination, lit amber, on the display)
  frontDestination(g, FX.destLook, 2 * (ez - 0.05), new THREE.Vector3(dir * (plate.face + 0.004), (e0 + e1) / 2, 0), ahead);
}
/** How far the windscreen's border and glass stand out from the surface (the nose's and on round onto the sides). */
const SCREEN_OUT = { border: 0.008, glass: 0.013 };
/** The nose's half-width at height y, s behind its tip (by default where the nose meets the sides at that height): the body's there (see tramHalfWidth), narrowed as the sides are there (see taper). */
function tramNoseHalfWidth(y: number, s = noseSetback(y) + noseRound()): number {
  return sectionHalfWidth(y) * taper(s);
}
/** Between two coupled trams, half the bar joining them: out of the nose's face to midway across the gap, a head where the two meet. */
function tramCouplingBar(c: NoseCtx): void {
  const { g, xF, dir, o, couplerY, dark } = c;
  if (o.frontOfTrain || o.rearOfTrain) return;
  const [back, reach] = [0.3, (FLEXITY.unitGap ?? UNIT_GAP) / 2];
  g.add(box(back + reach, 0.1, 0.1, dark, xF + (dir * (reach - back)) / 2, couplerY, 0));
  g.add(box(0.06, 0.18, 0.18, dark, xF + dir * (reach - 0.03), couplerY, 0));
}
const TRAM_NOSE: NoseType = {
  body: () => FX.red,
  halfWidth: tramNoseHalfWidth,
  // (rounded in plan: as a share of its depth, at u across its half-width where it meets the sides)
  plan: (u) => planSetback(Math.abs(u) * FX.noseShape.plan[FX.noseShape.plan.length - 1][0]) / noseRound(),
  // (heights as the profile has them, rounded over the top in it; the section's corners by its half-width there)
  lift: (_f, yy) => yy,
  profile: tramProfile,
  roof: () => 1,
  front: tramFront,
  setIn: tramSurface,
  // (level with the lamps' middle)
  logo: (c) => noseDbLogo(c, RAIL_TOP + (Math.min(...FX.lamps.map((l) => l.y)) + Math.max(...FX.lamps.map((l) => l.y))) / 2, 0.004, 0.26, 0.9, true, true),
  // (its coupler hidden inside the nose; between two trams a bar out to meet the other's)
  coupler: tramCouplingBar,
  lamps: tramLamps,
  couplerY: () => RAIL_TOP + 0.5,
};

export const FLEXITY: UnitType = {
  // (the driver's window: from the nose's top back to the cab door's border)
  driverWindow: () => (consist.dim.nose + FX.doorBorder) / 2,
  powerSupply: 'overhead',
  nose: TRAM_NOSE,
  spec: FLEXITY_SPEC,
  build: makeTramCar,
  // (each carriage a tram of its own, its sections by its length)
  form: (n, L) => Array.from({ length: n }, () => tramSections(L)).flat(),
  endWheelbase: FX.wheelbase,
  jointColor: FX.bellows,
  halfWidth: tramHalfWidth,
  tramStops: true,
  // (as far above its low floor as the other trains' drivers' are above theirs: 1.5 m)
  driverEye: FX.floor + 1.5,
  doors: (c) => tramLayout(c as DoorCar & { hung?: boolean }, 0).doors.map((d) => d.x),
  // A cab section's bogie 4.31 m in from its nose, the middle one's (or a lone section's axles) in
  // its middle, a hung one none; the body carried level with its bogie's axles
  bogies: (c, bogie) => {
    const x = tramBogieX(c as UnitCar);
    if (x === null) return { front: c.len / 2, back: c.len / 2 };
    bogie(x);
    return { front: x + FX.wheelbase / 2, back: -x + FX.wheelbase / 2 };
  },
};
