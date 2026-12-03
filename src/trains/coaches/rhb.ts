import * as THREE from 'three';
import { letterFont, letterGeometry } from '../../wallLetters';
import { box, mat, mesh } from '../../util';
import { RAIL_TOP } from '../../railway';
import { stock } from '../../stock';
import type { Car, CoachCar, CoachType } from '../types';
import { consist } from '../consist';
import { addSnowplough, lampMaterial, lampOn, roundedRect } from '../kit/parts';
import { addEmblemAt, addSideLetters } from '../kit/lettering';
import { addWheels } from '../kit/wheels';

/**
 * The RhB's hauled stock behind a long Allegra: EW II coaches and an ABt
 * (1701–1704) driving trailer. Heights above the rails; lengths along a car. Red, a
 * light grey band under the windows, a silver arched roof, silver doors near the ends.
 */
const RHB = {
  red: 0xd71f2b, band: 0xd5d8da, roof: 0xc4c7ca, door: 0xb9bdc0, under: 0x3a3d41,
  // The body comes down to just over the wheels, which are small
  bodyBottom: 0.5, eaves: 3.2, roofRise: 0.33, width: 2.65, wheelR: 0.29,
  band0: 1.6, band1: 1.68, win: [1.8, 2.8], winW: 1.05, pillar: 0.55,
  /** Doors: centre in from the coach's end (the driving trailer's behind its cab), width, top. */
  doorIn: 0.8, cabDoorIn: 2.3, doorW: 0.95, doorTop: 2.95,
  /** How far the doors are set back into the body. */
  doorIndent: 0.25,
  /** Bogie centres in from the ends, and their wheelbase. */
  bogieIn: 2.6, wheelbase: 1.9,
  /** Coupler height (its centre): its bottom level with the body's bottom (it's 0.22 m deep). */
  coupler: 0.61,
  /** Bottom of the gangways between coaches: just above the couplers. */
  gangwayBottom: 0.8,
};
/** An EW II coach's length (18.5 m), scaled with the chosen car length (the Allegra's 15.3 m by default). */
const rhbCoachLength = (L: number) => (L * 18.5) / 15.3;
/** The doors' centres: one near each end of a coach; the driving trailer's one behind its cab. */
const rhbDoors = (c: CoachCar) => (c.drivingTrailer ? [-c.len / 2 + RHB.cabDoorIn] : [-(c.len / 2 - RHB.doorIn), c.len / 2 - RHB.doorIn]);

/** A polygon with its corners rounded off (radius r, or less where the sides are short). */
function roundedPolygon(pts: THREE.Vector2[], r: number): THREE.Shape {
  const sh = new THREE.Shape();
  const n = pts.length;
  pts.forEach((p, i) => {
    const prev = pts[(i + n - 1) % n];
    const next = pts[(i + 1) % n];
    const a = prev.clone().sub(p);
    const b = next.clone().sub(p);
    const rr = Math.min(r, a.length() / 2, b.length() / 2);
    const p0 = p.clone().addScaledVector(a.normalize(), rr);
    const p1 = p.clone().addScaledVector(b.normalize(), rr);
    if (i === 0) sh.moveTo(p0.x, p0.y);
    else sh.lineTo(p0.x, p0.y);
    sh.quadraticCurveTo(p.x, p.y, p1.x, p1.y);
  });
  sh.closePath();
  return sh;
}

const rhbY = (h: number) => RAIL_TOP + h;
/** Places a flat part on one side of the body (s ±1), facing outwards. */
function onSide(o: THREE.Object3D, s: number): THREE.Object3D {
  o.position.z = s * (RHB.width / 2 + 0.01);
  if (s < 0) o.rotation.y = Math.PI;
  return o;
}

/** One RhB coach being built: its length, heights and shared materials. */
interface RhbBuild {
  g: THREE.Group;
  L: number;
  cab: boolean;
  /** The body's bottom and eaves. */
  bb: number;
  eaves: number;
  /** The driving trailer's cab end slopes back from `knee`, by `rake` at the roof, where the body starts at x0. */
  knee: number;
  rake: number;
  x0: number;
  red: THREE.Material;
  dark: THREE.Material;
  glass: THREE.Material;
  silver: THREE.Material;
}

/**
 * An RhB EW II coach, or (drivingTrailer) an ABt with its cab at the rear: a
 * red body on its own two bogies, coupled to its neighbours by central couplers with a
 * gangway between coaches.
 */
function makeRhbCoach(c: CoachCar, index: number): Car {
  const L = c.len;
  const rake = c.drivingTrailer ? 0.35 : 0;
  const r: RhbBuild = {
    g: new THREE.Group(),
    L,
    cab: c.drivingTrailer,
    bb: rhbY(RHB.bodyBottom),
    eaves: rhbY(RHB.eaves),
    knee: rhbY(1.15),
    rake,
    x0: -L / 2 + rake,
    red: mat(RHB.red, { roughness: 0.45 }),
    dark: mat(RHB.under, { roughness: 0.7 }),
    glass: mat(0x1f262d, { roughness: 0.15, metalness: 0.3, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    silver: mat(RHB.door, { roughness: 0.35, metalness: 0.3, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  };
  const doors = rhbDoors(c);
  const spans = doors.map((x) => [x - RHB.doorW / 2, x + RHB.doorW / 2]).sort((p, q) => p[0] - q[0]);
  rhbBody(r, spans);
  rhbSideDoors(r, doors);
  const [a, b] = rhbWindows(r, doors);

  // Lettering in white under the windows, in the middle
  const geo = letterGeometry(letterFont(), stock.lettering, { capHeight: 0.24, depth: 0.004, tracking: 0.1, maxWidth: (b - a) * 0.8 });
  if (geo) {
    addSideLetters(r.g, geo, mat(0xffffff, { roughness: 0.5 }), (a + b) / 2, rhbY(RHB.band0) - 0.4, RHB.width / 2 + 0.014);
  }

  // A central coupler at each end; the end facing the traction, which has no gangway,
  // shows the coach's own, unused; the driving trailer's cab at its rear
  for (const dir of [1, -1]) {
    const endX = (dir * L) / 2;
    r.g.add(box(0.35, 0.22, 0.3, r.dark, endX + dir * 0.175, rhbY(RHB.coupler), 0));
    if (dir > 0 && index === 0) rhbEndGangway(r, endX);
    if (r.cab && dir < 0) rhbCab(r, index === consist.coaches.length - 1);
  }

  const pivot = L / 2 - RHB.bogieIn;
  return { obj: r.g, offset: c.offset, wheels: rhbBogies(r), rods: [], pivot, pivotFront: pivot, pivotBack: pivot };
}

/**
 * The red body, full width except for a niche at each door from the floor to just above
 * it, with a step below; at a cab, its sloping end; the roof, the light grey band and
 * what's under the body.
 */
function rhbBody({ g, L, cab, bb, eaves, knee, rake, x0, red, dark }: RhbBuild, spans: number[][]): void {
  const W = RHB.width;
  const nicheTop = rhbY(RHB.doorTop) + 0.08;
  let from = x0;
  for (const [d0, d1] of spans) {
    if (d0 > from) g.add(box(d0 - from, eaves - bb, W, red, (from + d0) / 2, (bb + eaves) / 2, 0));
    g.add(box(d1 - d0, nicheTop - bb, W - 2 * RHB.doorIndent, red, (d0 + d1) / 2, (bb + nicheTop) / 2, 0));
    g.add(box(d1 - d0, eaves - nicheTop, W, red, (d0 + d1) / 2, (nicheTop + eaves) / 2, 0));
    // A step below the door, reaching out to the body's side, hung from the body by two links
    for (const s of [-1, 1]) {
      const sz = s * (W / 2 - (RHB.doorIndent + 0.05) / 2);
      g.add(box(d1 - d0 - 0.1, 0.06, RHB.doorIndent + 0.05, dark, (d0 + d1) / 2, bb - 0.16, sz));
      for (const e of [-1, 1]) g.add(box(0.04, 0.16, 0.04, dark, (d0 + d1) / 2 + e * ((d1 - d0) / 2 - 0.1), bb - 0.08, s * (W / 2 - RHB.doorIndent - 0.03)));
    }
    from = d1;
  }
  if (L / 2 > from) g.add(box(L / 2 - from, eaves - bb, W, red, (from + L / 2) / 2, (bb + eaves) / 2, 0));
  if (cab) {
    const prof = new THREE.Shape([new THREE.Vector2(-L / 2, bb), new THREE.Vector2(x0 + 0.001, bb), new THREE.Vector2(x0 + 0.001, eaves), new THREE.Vector2(x0, eaves), new THREE.Vector2(-L / 2, knee)]);
    g.add(mesh(new THREE.ExtrudeGeometry(prof, { depth: W, bevelEnabled: false }).translate(0, 0, -W / 2), red));
  }
  g.add(mesh(new THREE.CylinderGeometry(W / 2, W / 2, L / 2 - x0, 40, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).scale(1, RHB.roofRise / (W / 2), 1), mat(RHB.roof, { roughness: 0.4, metalness: 0.3 }), (x0 + L / 2) / 2, eaves, 0));
  // No skirt: under the body only a small equipment box in the middle
  g.add(box(1.8, 0.3, 1.4, dark, 0, bb - 0.15, 0));
  const bandMat = mat(RHB.band, { roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  // The band stops either side of each door's niche, and at the cab short of the sloping front
  let bf = cab ? -L / 2 + (Math.max(0, rhbY(RHB.band1) - knee) * rake) / (eaves - knee) + 0.15 : -L / 2;
  const bandRun = (a: number, b: number) => {
    if (b - a > 0.01) for (const s of [-1, 1]) g.add(box(b - a, rhbY(RHB.band1) - rhbY(RHB.band0), 0.01, bandMat, (a + b) / 2, (rhbY(RHB.band0) + rhbY(RHB.band1)) / 2, s * (W / 2 + 0.004)));
  };
  for (const [d0, d1] of spans) {
    bandRun(bf, d0);
    bf = d1;
  }
  bandRun(bf, L / 2);
  // A few vents along the roof
  for (const k of [-0.36, -0.12, 0.12, 0.36]) g.add(box(0.5, 0.08, 0.35, mat(0x9aa0a5), k * L, eaves + RHB.roofRise + 0.03, 0));
}

/** The side doors, at the back of their niches: silver, with two narrow windows. */
function rhbSideDoors({ g, bb, glass, silver }: RhbBuild, doors: number[]): void {
  const W = RHB.width;
  const doorFrame = mat(0x2b2e31, { roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  for (const x of doors) {
    for (const s of [-1, 1]) {
      const door = onSide(box(RHB.doorW, rhbY(RHB.doorTop) - bb + 0.05, 0.012, silver, x, (bb - 0.05 + rhbY(RHB.doorTop)) / 2, 0), s);
      door.position.z = s * (W / 2 - RHB.doorIndent + 0.01);
      g.add(door);
      for (const e of [-1, 1]) {
        // In a dark border, like the passenger windows
        const fr = onSide(mesh(new THREE.ShapeGeometry(roundedRect(0.22, 0.96, 0.08) as THREE.Shape, 4), doorFrame, x + e * 0.22, rhbY(RHB.win[0]) + 0.45, 0), s);
        fr.position.z = s * (W / 2 - RHB.doorIndent + 0.024);
        g.add(fr);
        const geo = new THREE.ShapeGeometry(roundedRect(0.16, 0.9, 0.06) as THREE.Shape, 4);
        const m = onSide(mesh(geo, glass, x + e * 0.22, rhbY(RHB.win[0]) + 0.45, 0), s);
        m.position.z = s * (W / 2 - RHB.doorIndent + 0.03);
        g.add(m);
      }
    }
  }
}

/** The passenger windows between the doors (the driving trailer: from its door to the far end), in dark borders. Returns where they start and end. */
function rhbWindows({ g, L, cab, glass }: RhbBuild, doors: number[]): [number, number] {
  const a = cab ? doors[0] + RHB.doorW / 2 + 0.5 : doors[0] + RHB.doorW / 2 + 0.55;
  const b = cab ? L / 2 - 0.9 : doors[1] - RHB.doorW / 2 - 0.55;
  const n = Math.max(1, Math.round((b - a + RHB.pillar) / (RHB.winW + RHB.pillar)));
  const ww = (b - a - (n - 1) * RHB.pillar) / n;
  const [w0, w1] = RHB.win.map(rhbY);
  const frame = mat(0x2b2e31, { roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  for (let k = 0; k < n; k++) {
    const cx = a + ww / 2 + k * (ww + RHB.pillar);
    for (const s of [-1, 1]) {
      g.add(onSide(mesh(new THREE.ShapeGeometry(roundedRect(ww + 0.08, w1 - w0 + 0.08, 0.12) as THREE.Shape, 6), frame, cx, (w0 + w1) / 2, 0), s));
      const m = onSide(mesh(new THREE.ShapeGeometry(roundedRect(ww, w1 - w0, 0.1) as THREE.Shape, 6), glass, cx, (w0 + w1) / 2, 0), s);
      m.position.z += Math.sign(m.position.z) * 0.004;
      g.add(m);
    }
  }
  return [a, b];
}

/** A gangway's rubber frame at the end at endX, with the end door inside it, just proud of the end wall: a window in its upper half, a handle. */
function rhbEndGangway({ g, glass, silver }: RhbBuild, endX: number): void {
  const rubber = mat(0x1b1c1e, { roughness: 0.95 });
  const gy0 = rhbY(RHB.gangwayBottom);
  const gy1 = rhbY(RHB.doorTop) + 0.05;
  for (const e of [-1, 1]) g.add(box(0.14, gy1 - gy0, 0.14, rubber, endX + 0.07, (gy0 + gy1) / 2, e * 0.63));
  g.add(box(0.14, 0.14, 1.4, rubber, endX + 0.07, gy1 - 0.07, 0));
  g.add(box(0.14, 0.1, 1.4, rubber, endX + 0.07, gy0 + 0.05, 0));
  const doorH = gy1 - gy0 - 0.25;
  const doorY = gy0 + 0.1 + doorH / 2;
  g.add(box(0.012, doorH, 0.9, silver, endX + 0.008, doorY, 0));
  g.add(box(0.01, doorH * 0.4 + 0.06, 0.56, mat(0x2b2e31, { roughness: 0.5 }), endX + 0.016, doorY + doorH * 0.18, 0)); // its border
  g.add(box(0.01, doorH * 0.4, 0.5, glass, endX + 0.022, doorY + doorH * 0.18, 0));
  g.add(box(0.03, 0.14, 0.03, mat(0xd9dcdf, { metalness: 0.6, roughness: 0.35 }), endX + 0.03, doorY - 0.1, 0.33));
}

/**
 * The driving trailer's cab at its rear (−x): a near-flat front sloping back above the
 * knee, with a two-pane windscreen, side windows, lights, the logo and a snowplough.
 * Its headlights are never lit, as the traction always leads; its tail lamps are if it's
 * the train's last vehicle (`rear`).
 */
function rhbCab(r: RhbBuild, rear: boolean): void {
  const { g, L, bb, eaves, knee, rake, dark } = r;
  const endX = -L / 2;
  const black = mat(0x15171a, { roughness: 0.35, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const frameD = mat(0x2b2e31, { roughness: 0.5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const { nx, ny } = rhbCabSlope(r);
  rhbWindscreen(r, black, frameD);
  rhbCabSideWindows(r, frameD);

  const face = endX - 0.01;
  const n0 = new THREE.Vector3(-1, 0, 0);
  // The lights on the upright part below the slope; the logo lying on the slope
  const faceAt = (yy: number) => face + Math.max(0, yy - knee) * (rake / (eaves - knee));
  const lampY = (bb + knee) / 2 + 0.03;
  for (const e of [-1, 1]) {
    lampOn(g, new THREE.Vector3(face, lampY, e * 0.85), n0, 0.09, lampMaterial('white', false));
    lampOn(g, new THREE.Vector3(face, lampY, e * 1.08), n0, 0.05, lampMaterial('red', rear));
  }
  // A white light high in the middle, on the slope just under the roof
  const topY = eaves - 0.18;
  lampOn(g, new THREE.Vector3(faceAt(topY) + nx * 0.01, topY + ny * 0.01, 0), new THREE.Vector3(nx, ny, 0), 0.09, lampMaterial('white', false));
  // The logo above the lights, in the locos' framed style
  const logoY = knee + 0.3;
  addEmblemAt(g, new THREE.Vector3(faceAt(logoY) + nx * 0.006, logoY + ny * 0.006, 0), new THREE.Vector3(nx, ny, 0), 0.42);
  addSnowplough(g, endX, -1, bb - 0.05, RHB.width - 0.6, dark);
}

/** The cab front's sloping upper part: its height, length, angle from upright and outward normal (nx, ny). */
function rhbCabSlope({ eaves, knee, rake }: RhbBuild) {
  const run = eaves - knee;
  const slopeLen = Math.hypot(rake, run);
  return { run, slopeLen, theta: Math.atan2(rake, run), nx: -run / slopeLen, ny: rake / slopeLen };
}

/** The windscreen: two panes in borders lying on the cab's sloping upper end. */
function rhbWindscreen(r: RhbBuild, black: THREE.Material, frameD: THREE.Material): void {
  const { g, L, knee, rake } = r;
  const { run, slopeLen, theta, nx, ny } = rhbCabSlope(r);
  for (const e of [-1, 1]) {
    // A 0.1 m pillar between them; 0.2 m of red at the outer edges
    const pw = RHB.width / 2 - 0.2 - 0.05;
    // As tall as the passenger windows and level with them, measured upright
    const [wy0, wy1] = RHB.win.map(rhbY);
    const ph = ((wy1 - wy0) * slopeLen) / run;
    const pane = new THREE.ShapeGeometry(roundedRect(pw - 0.08, ph - 0.08, 0.08) as THREE.Shape, 6).rotateY(-Math.PI / 2).rotateZ(-theta);
    const wyc = (wy0 + wy1) / 2;
    const m = mesh(pane, black, -L / 2 + (rake * (wyc - knee)) / run + nx * 0.012, wyc + ny * 0.012, e * (0.05 + pw / 2));
    const rim = new THREE.ShapeGeometry(roundedRect(pw, ph, 0.1) as THREE.Shape, 6).rotateY(-Math.PI / 2).rotateZ(-theta);
    const fm = mesh(rim, frameD, -L / 2 + (rake * (wyc - knee)) / run + nx * 0.006, wyc + ny * 0.006, e * (0.05 + pw / 2));
    fm.castShadow = false;
    g.add(fm);
    m.castShadow = false;
    g.add(m);
  }
}

/**
 * The cab's side windows: one whose front edge follows the slope of the front, and a
 * square one behind it; both as tall as the passenger windows, in borders.
 */
function rhbCabSideWindows({ g, L, eaves, knee, rake, glass }: RhbBuild, frameD: THREE.Material): void {
  const W = RHB.width;
  const endX = -L / 2;
  const [wy0, wy1] = RHB.win.map(rhbY);
  const slopeX = (yy: number) => endX + Math.max(0, yy - knee) * (rake / (eaves - knee)) + 0.15;
  const back = endX + 0.62;
  const tri = roundedPolygon([new THREE.Vector2(back - 0.04, wy0 + 0.04), new THREE.Vector2(back - 0.04, wy1 - 0.04), new THREE.Vector2(slopeX(wy1) + 0.04, wy1 - 0.04), new THREE.Vector2(slopeX(wy0) + 0.04, wy0 + 0.04)], 0.08);
  const sq = wy1 - wy0;
  const triRim = roundedPolygon([new THREE.Vector2(back, wy0), new THREE.Vector2(back, wy1), new THREE.Vector2(slopeX(wy1), wy1), new THREE.Vector2(slopeX(wy0), wy0)], 0.1);
  for (const s of [-1, 1]) {
    const r1 = mesh(new THREE.ShapeGeometry(triRim), frameD, 0, 0, s * (W / 2 + 0.008));
    r1.castShadow = false;
    g.add(r1);
    const r2 = onSide(mesh(new THREE.ShapeGeometry(roundedRect(sq, sq, 0.1) as THREE.Shape, 4), frameD, back + 0.1 + sq / 2, (wy0 + wy1) / 2, 0), s);
    r2.position.z -= s * 0.004;
    g.add(r2);
    const m1 = mesh(new THREE.ShapeGeometry(tri), mat(0x1f262d, { roughness: 0.15, metalness: 0.3, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), 0, 0, s * (W / 2 + 0.012));
    m1.castShadow = false;
    g.add(m1);
    const sqm = onSide(mesh(new THREE.ShapeGeometry(roundedRect(sq - 0.08, sq - 0.08, 0.08) as THREE.Shape, 4), glass, back + 0.1 + sq / 2, (wy0 + wy1) / 2, 0), s);
    sqm.position.z += s * 0.004;
    g.add(sqm);
  }
}

/** Bogies near each end: frames and wheels. Returns the wheels. */
function rhbBogies({ g, L, bb, dark }: RhbBuild): THREE.Object3D[] {
  const xs: number[] = [];
  const frameZ = consist.wheelZ + 0.22;
  for (const cx of [L / 2 - RHB.bogieIn, -(L / 2 - RHB.bogieIn)]) {
    xs.push(cx + RHB.wheelbase / 2, cx - RHB.wheelbase / 2);
    for (const s of [-1, 1]) g.add(box(RHB.wheelbase + 0.7, 0.3, 0.14, dark, cx, RAIL_TOP + RHB.wheelR + 0.06, s * frameZ));
    const top = RAIL_TOP + RHB.wheelR + 0.21;
    if (bb - top > 0.02) g.add(box(0.8, bb - top + 0.02, 2 * frameZ + 0.14, dark, cx, (top + bb) / 2, 0));
  }
  return addWheels(g, xs, false, undefined, RHB.wheelR).wheels;
}

/** The bellows between two coaches (across, height): a rounded rectangle about the end door. */
function rhbGangway(): [number, number][] {
  const hw = 0.7;
  const y0 = RAIL_TOP + RHB.gangwayBottom;
  const y1 = RAIL_TOP + RHB.doorTop + 0.05;
  const r = 0.2;
  const pts: [number, number][] = [];
  const corner = (cz: number, cy: number, a0: number) => {
    for (let i = 0; i <= 4; i++) {
      const a = a0 + (i / 4) * (Math.PI / 2);
      pts.push([cz + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  };
  corner(hw - r, y1 - r, 0);
  corner(-hw + r, y1 - r, Math.PI / 2);
  corner(-hw + r, y0 + r, Math.PI);
  corner(hw - r, y0 + r, (3 * Math.PI) / 2);
  return pts;
}

/** RhB EW II coaches, coupled by central couplers; the driving trailer an ABt. */
export const RHB_COACHES: CoachType = {
  build: makeRhbCoach,
  doors: rhbDoors,
  length: rhbCoachLength,
  pivot: (len) => (len - 2 * RHB.bogieIn) / 2,
  width: RHB.width,
  gangway: rhbGangway,
};
