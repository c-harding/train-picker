import * as THREE from 'three';
import { letterFont, letterGeometry } from '../../wallLetters';
import { box, flatOn, mat, mesh, meshFrom } from '../../util';
import { RAIL_TOP } from '../../railway';
import { stock } from '../../stock';
import type { Car, CarEnds, CarSpec, Drawbar, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { BAND_GLASS, ICE_LETTERS } from '../liveries';
import { curveRoofEnd, iceSkirtSection, lampMaterial, roundedRect } from '../kit/parts';
import { addSideLetters } from '../kit/lettering';
import { addUnitPantograph } from '../kit/pantograph';
import { bogieInset, EMU_SPECS, endWheelbase, UNIT_WHEEL_R, unitBody, unitRunningGear } from '../kit/units';
import { buildNose, type NoseCtx, noseDbLogo, type NoseFrame, noseRound, type NoseType, skirtFlankX, skirtOutline, smoothSqueeze, SqueezeAbove, uprightOn } from '../kit/nose';

/**
 * DB's ICE 2 (heights above the rails): white down to a grey skirt (white round the nose), a red
 * stripe below the windows sweeping down to the nose's tip; plug doors with an oval window.
 */
export const ICE = {
  white: 0xf2f3f1, red: 0xec0016, grey: 0xa3a8ad, under: 0x6f7378, glass: 0x3a3a42, band: 0x111214, letters: ICE_LETTERS,
  /** The stripe (bottom, top), and its bottom at the nose's tip. */
  stripe: [1.3, 1.55], stripeTip: 1.0,
  /** The skirts' bottom (grey along the sides, white round the nose). */
  skirtBottom: 0.43,
  /** The windows (bottom, top), the width they're kept nearest, the pillar between, their corners' radius. */
  win: [1.95, 2.95], winTarget: 1.45, pillar: 0.3, winR: 0.08,
  /** Doors: width (one leaf), bottom, top; the oval window (bottom, top, width). */
  door: { w: 0.9, bottom: 1.12, top: 3.25, oval: [1.91, 2.99, 0.34] /* half a window corner radius beyond the windows, top and bottom */ },
  /** Bogie centres in from a car's end at a gangway (a cab end's: EMU_SPECS.ice2.endBogie). */
  bogieIn: 3.7,
  /** The intermediate cars' lower roof: where its curve starts (eaves), and its rise to the same top. */
  coachRoof: { eaves: 3.1, rise: 0.74 },
  /** The nose's windscreen (bottom, top, half-width). */
  screen: [2.35, 3.05, 0.72],
  /** The driver's side window (its upright back edge behind the nose's tip, its bottom, at most its top); the power car's door's front edge behind the tip; the lamps (across, height); the nose's profile heights. */
  sideWin: { back: 3.2, bottom: 2.68, top: 3.27 }, cabDoorFront: 6.2, lampU: 0.47, lampY: 1.62 /* housings wholly on the flat slope, above slopeFrom */, slopeFrom: 1.45 /* where the rounded tip gives way to the straight slope */, tipY: 1.05 /* the tip's most forward point */, slopeTo: 2.0 /* the slope's end at the windscreen's top, this far behind the tip */,
};
export const ICE2_NOSE: NoseType = {
  body: () => ICE.white,
  roughness: 0.4,
  profile: ice2Profile,
  // The middle outline reaches the roof's top, the flanks' only the eaves: squeezed above the windscreen's top.
  sides: (f, mid) => new SqueezeAbove(mid, ICE_TOP_Y, f.eavesN + f.rise, (f.eavesN - ICE_TOP_Y) / (f.eavesN + f.rise - ICE_TOP_Y)),
  plan: iceRound,
  // Unscaled, so truly flat, up to the windscreen's top; the roof's arch only in the rounding above.
  lift: (f, y, hu) => {
    const H0 = f.eavesN - f.bb;
    const h0 = ICE_TOP_Y - f.bb;
    return smoothSqueeze(y, ICE_TOP_Y, f.bb + H0 + f.rise, (hu - h0) / (H0 + f.rise - h0));
  },
  // Where two half-trains couple: cut off just below the lamps' housings, the coupler showing.
  cut: { y: ICE.lampY - 0.13, tipY: ICE.tipY },
  flankStripes: ice2FlankStripes,
  front: ice2Front,
  logo: ice2Logo,
  lamps: ice2Lamps,
  couplerY: ice2CouplerY,
  coupler: ice2Coupler,
  skirt: ice2Skirt,
};

/** A power car, n − 1 intermediate cars and the driving trailer; above a real half-train (7), two halves coupled, each led by its power car. */
function ice2Formation(n: number, L: number): CarSpec[] {
  const half = (k: number): CarSpec[] => [
    // The power car scales with the cars, but never past its real 20.56 m.
    { len: Math.min(20.56, (L * 20.56) / 26.4), cabFront: true, cabRear: false, pantoFront: null, pantoRear: null, role: 'power' },
    ...Array.from({ length: Math.max(0, k - 1) }, () => ({ len: L, cabFront: false, cabRear: false, pantoFront: null, pantoRear: null, role: 'coach' as const })),
    { len: L, cabFront: false, cabRear: true, pantoFront: null, pantoRear: null, role: 'drivingTrailer' },
  ];
  return n <= 7 ? half(n) : [...half(Math.ceil(n / 2)), ...half(Math.floor(n / 2))];
}

/** Whether a car is too short for two bogies clear of each other: then it runs on a single axle at each end. */
function iceSingle(c: CarEnds): boolean {
  const inF = Math.min(c.cabFront ? consist.endBogie : ICE.bogieIn, c.len / 2 - 1.6);
  const inR = Math.min(c.cabRear ? consist.endBogie : ICE.bogieIn, c.len / 2 - 1.6);
  return c.len - inF - inR < 2.5 + 1.4; // a wheelbase and the frames' overhang, with a gap
}
/** A bogie's centre in from the car's end, a cab end's further in, under the nose's back. */
function iceBogieInset(c: CarEnds, front: boolean): number {
  const cab = front ? c.cabFront : c.cabRear;
  if (iceSingle(c)) return Math.max(cab ? 1.8 : 1.2, c.len * 0.22);
  return Math.min(cab ? consist.endBogie : ICE.bogieIn, c.len / 2 - 1.6);
}

/**
 * A car's doors and windows: a coach has a door near each end, a driving trailer one at its
 * gangway end and one some way behind the nose (the lettering between), the power car none.
 */
function iceLayout(c: CarEnds & { role?: UnitCar['role'] }): { doors: number[]; windows: { x: number; w: number }[]; letters?: number; lettersW?: number } {
  const D = consist.dim;
  if (c.role === 'power') return { doors: [], windows: [] };
  const half = c.len / 2;
  const endDoor = half - D.jointGap / 2 - 0.25 - ICE.door.w / 2;
  const cabSide = half - D.nose - noseRound(); // where a cab end's flat side starts
  let front = c.cabFront ? cabSide - 2.5 - ICE.door.w / 2 : endDoor;
  let rear = c.cabRear ? -(cabSide - 2.5 - ICE.door.w / 2) : -endDoor;
  // On a short car the cab end's door comes forward, no nearer than just behind the nose.
  if (c.cabFront) front = Math.min(front, cabSide - 0.2 - ICE.door.w / 2);
  if (c.cabRear) rear = Math.max(rear, -(cabSide - 0.2 - ICE.door.w / 2));
  if (c.cabFront && front - rear < ICE.door.w + 0.6) front = Math.max(rear + ICE.door.w + 0.6, Math.min(cabSide - 0.2 - ICE.door.w / 2, front));
  if (c.cabRear && front - rear < ICE.door.w + 0.6) rear = Math.min(front - ICE.door.w - 0.6, Math.max(-(cabSide - 0.2 - ICE.door.w / 2), rear));
  // A driving trailer too short for a window between its two doors has just the one, at its
  // gangway end; a short intermediate car, if two still don't fit, one in the middle.
  const roomBetween = front - rear - ICE.door.w - 0.7;
  let doors: number[];
  if (roomBetween >= 0.7 * ICE.winTarget) doors = [rear, front];
  else if (c.cabFront) doors = [-endDoor];
  else if (c.cabRear) doors = [endDoor];
  else doors = front - rear >= ICE.door.w + 0.6 ? [rear, front] : [(rear + front) / 2];
  if (doors.length === 1) {
    front = doors[0];
    rear = doors[0];
  }
  const a = rear + ICE.door.w / 2 + 0.35;
  const b = front - ICE.door.w / 2 - 0.35;
  const P = ICE.pillar;
  const k = Math.max(1, Math.round((b - a + P) / (ICE.winTarget + P)));
  const w = (b - a - (k - 1) * P) / k;
  const windows: { x: number; w: number }[] = w > 0.3 && b - a > 0.3 ? Array.from({ length: k }, (_, i) => ({ x: a + w / 2 + i * (w + P), w })) : [];
  // A short driving trailer with just the one door gets a window, not the lettering, between
  // it and the nose.
  if ((c.cabFront || c.cabRear) && doors.length === 1) {
    const e = c.cabFront ? 1 : -1;
    const wa = e * doors[0] + ICE.door.w / 2 + 0.35; // distances along, towards the nose
    const wb = cabSide - 0.3;
    if (wb - wa >= 0.6) {
      const ww = Math.min(wb - wa, ICE.winTarget);
      windows.push({ x: e * (wa + ww / 2), w: ww });
    }
    return { doors, windows };
  }
  const letters = c.cabFront ? (cabSide + front + ICE.door.w / 2) / 2 : c.cabRear ? -(cabSide - rear + ICE.door.w / 2) / 2 : undefined;
  // The room for it: between the door and where the nose's flat side ends, less a margin each end.
  const lettersW = c.cabFront ? cabSide - (front + ICE.door.w / 2) - 0.4 : c.cabRear ? cabSide - (-rear + ICE.door.w / 2) - 0.4 : undefined;
  return { doors, windows, letters, lettersW };
}

/** How far the front is rounded back in plan at u across, as a fraction of the rounding: not at all over the windscreen's width, then a quarter circle out to the side. */
function iceRound(u: number): number {
  const u0 = ICE.screen[2];
  const a = Math.abs(u);
  if (a <= u0) return 0;
  const t = Math.min(1, (a - u0) / (1 - u0));
  return 1 - Math.sqrt(Math.max(0, 1 - t * t));
}

/** An ICE 2 car: white, a grey skirt below, the red stripe. */
function makeIceCar(c: UnitCar, index: number): Car {
  const D = consist.dim;
  // The intermediate cars' roof curves down lower; the power car's and trailer's match their noses.
  const E = c.role === 'coach' ? { eaves: RAIL_TOP + ICE.coachRoof.eaves, rise: ICE.coachRoof.rise } : { eaves: D.eaves, rise: D.roofRise };
  const g = new THREE.Group();
  const W = D.width;
  const bb = D.bodyBottom;
  const y = (h: number) => RAIL_TOP + h;
  const dark = mat(ICE.under, { roughness: 0.8 });
  const glass = mat(BAND_GLASS, { roughness: 0.15, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const seamMat = mat(0x9aa0a6, { roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const [xa, xb] = unitBody(c);
  const bodyL = xb - xa;
  const mid = (xa + xb) / 2;
  const sa = c.cabRear ? xa + noseRound() - 0.01 : xa;
  const sb = c.cabFront ? xb - noseRound() + 0.01 : xb;
  const sideL = sb - sa;
  const sideMid = (sa + sb) / 2;
  const white = mat(ICE.white, { roughness: 0.4 });
  const band = (y0: number, y1: number, color: number) => g.add(box(sideL + 0.01, y1 - y0, W + 0.012, mat(color, { roughness: 0.45 }), sideMid, (y0 + y1) / 2, 0));
  g.add(box(sideL, E.eaves - bb, W, white, sideMid, (bb + E.eaves) / 2, 0));
  band(y(ICE.stripe[0]), y(ICE.stripe[1]), ICE.red);
  const roof = new THREE.CylinderGeometry(W / 2, W / 2, bodyL, 48, 1, false, 0, Math.PI)
    .rotateZ(Math.PI / 2)
    .scale(1, E.rise / (W / 2), 1);
  // The ends where cars meet: grey, the body's section over the roof's arch.
  {
    const sh = new THREE.Shape();
    sh.moveTo(-W / 2, bb);
    sh.lineTo(W / 2, bb);
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI;
      sh.lineTo((Math.cos(a) * W) / 2, E.eaves + Math.sin(a) * E.rise);
    }
    const endM = new THREE.MeshStandardMaterial({ color: ICE.grey, roughness: 0.5, side: THREE.DoubleSide });
    for (const [cab, x] of [[c.cabFront, sb + 0.003], [c.cabRear, sa - 0.003]] as const) {
      if (cab) continue;
      g.add(mesh(new THREE.ShapeGeometry(sh).rotateY(Math.PI / 2), endM, x, 0, 0));
    }
  }
  // At a cab the roof's end follows the nose's top, rounded back only beside the windscreen.
  if (c.cabFront) curveRoofEnd(roof, bodyL / 2, -1, W / 2, noseRound(), false, iceRound);
  if (c.cabRear) curveRoofEnd(roof, -bodyL / 2, 1, W / 2, noseRound(), false, iceRound);
  g.add(mesh(roof, white, mid, E.eaves, 0));
  // A grey skirt along the body, open over the bogies (or single axles); at a cab the nose's
  // white skirt runs on ahead of its bogie.
  {
    const top = bb + 0.01;
    const bot = RAIL_TOP + ICE.skirtBottom;
    const skirtM = mat(ICE.grey, { roughness: 0.5 });
    const single = iceSingle(c);
    const clear = (single ? 0 : endWheelbase() / 2) + UNIT_WHEEL_R + 0.1;
    const fB = c.len / 2 - bogieInset(c, true);
    const rB = -(c.len / 2 - bogieInset(c, false));
    const spans: [number, number][] = [
      [c.cabRear ? rB - clear : sa, rB - clear],
      [rB + clear, fB - clear],
      [fB + clear, c.cabFront ? fB + clear : sb],
    ];
    // In section a quarter circle, curving in from upright at the body to level at its depth.
    const rr = top - bot;
    const arc = (a: number, b: number, side: number) => {
      const N = 10;
      const pos: number[] = [];
      const idx: number[] = [];
      for (let k = 0; k <= N; k++) {
        const th = (k / N) * (Math.PI / 2);
        const z = side * (W / 2 - 0.005 - rr * (1 - Math.cos(th)));
        const yy = top - rr * Math.sin(th);
        pos.push(a, yy, z, b, yy, z);
        if (k) idx.push(2 * k - 2, 2 * k - 1, 2 * k, 2 * k - 1, 2 * k + 1, 2 * k);
      }
      g.add(meshFrom(pos, idx, new THREE.MeshStandardMaterial({ color: ICE.grey, roughness: 0.5, side: THREE.DoubleSide }), true));
    };
    // Level under the car between the curves, closed by end plates at each stretch's ends.
    const plateM = new THREE.MeshStandardMaterial({ color: ICE.grey, roughness: 0.5, side: THREE.DoubleSide });
    for (const [a, b] of spans) {
      if (b - a < 0.05) continue;
      for (const side of [-1, 1]) arc(a, b, side);
      g.add(box(b - a, 0.01, W - 0.01 - 2 * rr, skirtM, (a + b) / 2, bot, 0));
      for (const x of [a, b]) g.add(mesh(iceSkirtSection(W / 2 - 0.005, top, rr), plateM, x, 0, 0));
    }
  }
  const DR = ICE.door;
  // A door's outline: up the flat side to the eaves, then following the roof's curve, its top
  // edge lying on the curve.
  const archZ = (h: number) => (W / 2 + 0.01) * Math.sqrt(Math.max(0, 1 - ((h - E.eaves) / E.rise) ** 2));
  const seams = (x0: number, x1: number, side: number, bottom = DR.bottom) => {
    const z = side * (W / 2 + 0.01);
    const [d0, d1] = [y(bottom), y(DR.top)];
    const flatTop = Math.min(d1, E.eaves);
    for (const x of [x0, x1]) g.add(box(0.02, flatTop - d0, 0.008, seamMat, x, (d0 + flatTop) / 2, z));
    g.add(box(x1 - x0 + 0.02, 0.02, 0.008, seamMat, (x0 + x1) / 2, d0, z));
    if (d1 > E.eaves) {
      const N = 8;
      for (let i = 0; i < N; i++) {
        const ya = E.eaves + ((d1 - E.eaves) * i) / N;
        const yb = E.eaves + ((d1 - E.eaves) * (i + 1)) / N;
        const za = side * archZ(ya);
        const zb = side * archZ(yb);
        for (const x of [x0, x1]) {
          const seg = box(0.02, Math.hypot(yb - ya, zb - za) + 0.004, 0.008, seamMat, x, (ya + yb) / 2, (za + zb) / 2);
          seg.rotation.x = Math.atan2(zb - za, yb - ya);
          g.add(seg);
        }
      }
      const zt = archZ(d1);
      const nz = zt / (W / 2 + 0.01) ** 2;
      const ny = (d1 - E.eaves) / E.rise ** 2;
      const topSeam = box(x1 - x0 + 0.02, 0.02, 0.008, seamMat, (x0 + x1) / 2, d1, side * zt);
      topSeam.rotation.x = Math.atan2(-ny, side * nz);
      g.add(topSeam);
    } else g.add(box(x1 - x0 + 0.02, 0.02, 0.008, seamMat, (x0 + x1) / 2, d1, z));
  };
  const flat = flatOn(g, W / 2);
  const layout = iceLayout(c);
  const [o0, o1, ow] = DR.oval;
  const letterAt: { x: number; cap: number; maxW: number }[] = [];
  for (const side of [-1, 1]) {
    for (const x of layout.doors) {
      seams(x - DR.w / 2, x + DR.w / 2, side);
      flat(new THREE.ShapeGeometry(roundedRect(ow, o1 - o0, ow / 2) as THREE.Shape, 10), glass, x, y((o0 + o1) / 2), side, 0.014);
    }
    // The windows in one black band, from the first to the last.
    if (layout.windows.length) {
      const f = layout.windows[0];
      const l = layout.windows[layout.windows.length - 1];
      const x0 = f.x - f.w / 2;
      const x1 = l.x + l.w / 2;
      flat(new THREE.ShapeGeometry(roundedRect(x1 - x0, ICE.win[1] - ICE.win[0], ICE.winR) as THREE.Shape, 6), mat(ICE.band, { roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), (x0 + x1) / 2, y((ICE.win[0] + ICE.win[1]) / 2), side, 0.011);
    }
    for (const win of layout.windows) flat(new THREE.ShapeGeometry(roundedRect(win.w, ICE.win[1] - ICE.win[0], ICE.winR) as THREE.Shape, 6), glass, win.x, y((ICE.win[0] + ICE.win[1]) / 2), side, 0.014);
  }
  // Only where there's flat side enough for it.
  if (layout.letters !== undefined && (layout.lettersW ?? 0) >= 0.8) letterAt.push({ x: layout.letters, cap: 0.62, maxW: layout.lettersW! });
  if (c.role === 'power') {
    // The power car: its cab door just behind the nose, the lettering, two grilles high up and
    // a pantograph, laid out in distances back from the nose's tip; each left off a short car
    // where it doesn't fit.
    const e = c.cabFront ? 1 : -1;
    const at = (d: number) => e * (c.len / 2 - d); // d behind the tip
    const flatFrom = D.nose + noseRound() + 0.1;
    const flatTo = c.len - D.jointGap / 2 - 0.2;
    const DW = 0.65;
    // The door at ICE.cabDoorFront, or as far forward as the flat side allows.
    const dF = Math.min(Math.max(ICE.cabDoorFront, flatFrom), flatTo - DW);
    const hasDoor = dF >= flatFrom - 1e-6;
    const dB = hasDoor ? dF + DW : flatFrom - 0.2;
    // The grilles: 2 m long, one 4.4 m behind the door, one 3.2 m from the far end; each only
    // where it fits clear of the door, the other and the end.
    const grilles: number[] = [];
    for (const gd of [dB + 4.4, c.len - 3.2]) {
      if (gd - 1.0 < dB + 0.3 || gd + 1.0 > flatTo) continue;
      if (grilles.some((o) => Math.abs(o - gd) < 2.3)) continue;
      grilles.push(gd);
    }
    for (const side of [-1, 1]) {
      if (hasDoor) seams(Math.min(at(dF), at(dF + DW)), Math.max(at(dF), at(dF + DW)), side, ICE.stripe[0]); // down only to the stripe's bottom
      for (const gd of grilles) {
        const gx = at(gd);
        flat(new THREE.PlaneGeometry(2.0, 0.42), mat(0xd3d7da, { roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), gx, y(2.98), side, 0.01);
        for (let k = 0; k < 6; k++) flat(new THREE.PlaneGeometry(1.9, 0.02), mat(0x9ea3a8, { roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), gx, y(2.8 + k * 0.07), side, 0.012);
      }
    }
    // The lettering between the door and the first grille, or the end.
    const lEnd = grilles.length ? Math.min(...grilles) - 1.0 : flatTo;
    const lRoom = lEnd - dB - 0.4;
    if (lRoom >= 0.8) letterAt.push({ x: at((dB + lEnd) / 2), cap: 0.62, maxW: Math.min(2.9, lRoom) });
    // The pantograph 2.5 m from the far end, never over the nose.
    const pd = Math.max(c.len - 2.5, flatFrom + 0.6);
    addUnitPantograph(g, at(pd), e, true);
  }
  // The lettering setting, in grey, where the real train has "ICE".
  if (letterAt.length && stock.lettering) {
    const letterMat = mat(ICE.letters, { roughness: 0.5 });
    for (const { x, cap, maxW } of letterAt) {
      const geo = letterGeometry(letterFont(), stock.lettering, { capHeight: cap, depth: 0.004, tracking: 0.1, maxWidth: maxW });
      if (!geo) continue;
      geo.computeBoundingBox();
      const bbx = geo.boundingBox!;
      geo.translate(-(bbx.min.x + bbx.max.x) / 2, 0, 0);
      addSideLetters(g, geo, letterMat, x, y((ICE.win[0] + ICE.win[1]) / 2) - cap / 2, W / 2 + 0.012);
    }
  }
  const front = c.cabFront ? buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false, bogieIn: bogieInset(c, true), single: iceSingle(c) }) : null;
  const rear = c.cabRear ? buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index), bogieIn: bogieInset(c, false), single: iceSingle(c) }) : null;
  return { ...unitRunningGear(g, c, dark), coupler: front?.coupler ?? rear?.coupler };
}


/** The ICE 2's windscreen's top: below it the front is flat across, above it rounding over into the roof. */
const ICE_TOP_Y = RAIL_TOP + ICE.screen[1] + 0.05;
/** The ICE 2's profile: a rounded tip up to the lights, a straight slope up to the windscreen's top, then rounding over into the roof. */
function ice2Profile(f: NoseFrame): THREE.Curve<THREE.Vector2> {
  const { xF, xR, bb, eavesN, rise, dir } = f;
  const yL = RAIL_TOP + ICE.slopeFrom;
  const yW = RAIL_TOP + ICE.screen[1] + 0.05;
  const A = new THREE.Vector2(xF - dir * 0.2, yL);
  const B = new THREE.Vector2(xF - dir * ICE.slopeTo, yW);
  const along = B.clone().sub(A).normalize();
  const path = new THREE.CurvePath<THREE.Vector2>();
  // The tip roughly symmetrical about its most forward point (ICE.tipY): rounding back
  // below it to the bottom edge as above it into the slope.
  const T = new THREE.Vector2(xF, RAIL_TOP + ICE.tipY);
  path.add(new THREE.CubicBezierCurve(new THREE.Vector2(xF - dir * 0.1, bb), new THREE.Vector2(xF - dir * 0.02, bb + 0.04), new THREE.Vector2(xF, T.y - 0.08), T));
  path.add(new THREE.CubicBezierCurve(T, new THREE.Vector2(xF, T.y + 0.12), A.clone().addScaledVector(along, -0.2), A));
  path.add(new THREE.LineCurve(A, B));
  // The middle outline rises to the roof's top; the flanks are squeezed (ICE2_NOSE.sides).
  const top = eavesN + rise;
  const span = (B.x - xR) * dir; // the rounding's length
  path.add(new THREE.CubicBezierCurve(B, B.clone().addScaledVector(along, 0.3 * span), new THREE.Vector2(xR + dir * 0.45 * span, top), new THREE.Vector2(xR, top)));
  return path;
}
/** The red stripe's bottom and top at x: level along the body, sweeping down from where the flank starts to the tip. */
function iceStripe(f: NoseFrame, x: number): [number, number] {
  const { xF, xR, dir, pr } = f;
  const x0 = xR - dir * pr;
  const d = THREE.MathUtils.clamp(((x - x0) * dir) / ((xF - x0) * dir), 0, 1);
  const k = d ** 1.6;
  const lo = RAIL_TOP + ICE.stripe[0] + (ICE.stripeTip - ICE.stripe[0]) * k;
  return [lo, lo + (ICE.stripe[1] - ICE.stripe[0]) * (1 - 0.25 * k)];
}
function ice2FlankStripes(c: NoseCtx): void {
  const { g, W, xF, xR, dir, pr, flankTopAt } = c;
    const redM = mat(ICE.red, { roughness: 0.45, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    for (const side of [-1, 1]) {
      const pos: number[] = [];
      const idx: number[] = [];
      let n = 0;
      const x0 = xR - dir * pr;
      const x1 = xF - dir * pr; // the flat flank ends where the nose's plan rounding begins
      for (let i = 0; i <= 600; i++) {
        const x = x0 + ((x1 - x0) * i) / 600;
        const [lo, hi0] = iceStripe(c, x);
        const hi = Math.min(hi0, flankTopAt(x));
        if (hi <= lo) break;
        pos.push(x, lo, side * (W / 2 + 0.004), x, hi, side * (W / 2 + 0.004));
        if (n) idx.push(2 * n - 2, 2 * n, 2 * n - 1, 2 * n - 1, 2 * n, 2 * n + 1);
        n++;
      }
      if (n < 2) continue;
      g.add(meshFrom(pos, idx, redM));
    }
}
function ice2Front(c: NoseCtx): void {
  const { g, W, bb, xF, dir, pr, glass, cut, surf, tAtY, tAtYRaw, patch, gridMesh, frontOnly, flankTopAt } = c;
    const yy = (h: number) => RAIL_TOP + h;
    const tStripe = (u: number, top: boolean) => {
      let lo = 0;
      let hi = 1;
      for (let k = 0; k < 30; k++) {
        const m = (lo + hi) / 2;
        const p = surf(m, u);
        const [s0, s1] = iceStripe(c, p.x);
        if (p.y < (top ? s1 : s0)) lo = m;
        else hi = m;
      }
      return (lo + hi) / 2;
    };
    patch((u) => tStripe(u, false), (u) => tStripe(u, true), -1, 1, 0.008, mat(ICE.red, { roughness: 0.45 }));
    const [w0, w1, wu] = ICE.screen;
    patch((u) => tAtY(u, yy(w0)), (u) => tAtY(u, yy(w1)), -wu, wu, 0.012, glass);
    // The driver's side window on each flank: an upright back edge, its top and front
    // following the nose's slope forward to a point.
    {
      const backX = xF - dir * ICE.sideWin.back;
      const bot = yy(ICE.sideWin.bottom);
      // Forward along the flank's outline, 8 cm inside it, until that meets the bottom.
      let frontX = backX;
      for (let i = 1; i <= 800; i++) {
        const x = backX + ((xF - dir * pr - backX) * i) / 800;
        if (flankTopAt(x) - 0.08 <= bot + 0.002) break;
        frontX = x;
      }
      for (const side of [-1, 1]) {
        const pts: THREE.Vector2[] = [new THREE.Vector2(backX, bot)];
        const N = 96;
        for (let i = 0; i <= N; i++) {
          const x = backX + ((frontX - backX) * i) / N;
          pts.push(new THREE.Vector2(x, Math.min(yy(ICE.sideWin.top), flankTopAt(x) - 0.08)));
        }
        pts.push(new THREE.Vector2(frontX, bot));
        const valid = pts.filter((q) => q.y > bot + 0.05);
        if (valid.length < 2) continue;
        const shape = [new THREE.Vector2(backX, bot), ...pts.slice(1, -1).filter((q) => q.y > bot), new THREE.Vector2(frontX, bot)];
        const geo = new THREE.ShapeGeometry(new THREE.Shape(shape.map((q) => new THREE.Vector2(q.x, q.y))));
        const ps = geo.attributes.position;
        for (let k = 0; k < ps.count; k++) ps.setZ(k, side * (W / 2 + 0.014));
        ps.needsUpdate = true;
        geo.computeVertexNormals();
        const m = mesh(geo, mat(ICE.glass, { roughness: 0.12, metalness: 0.4, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
        m.castShadow = false;
        g.add(m);
      }
    }
  if (cut) {
      // The cut face: black, on the plane, out to where the uncut nose curves back behind it.
      const uEdge = cut.edgeU; // the same edge the nose is trimmed to
      const faceTop = gridMesh(16, 24, (a, b) => {
        const h = bb + (cut.y - bb) * a;
        const ue = uEdge(h);
        const u = -ue + 2 * ue * b;
        const pz = cut.raw(tAtYRaw(u, h), u).z;
        return new THREE.Vector3(cut.x, h, pz); // flush on the plane, drawn over the white and paint lying on it
      }, cut.face);
      frontOnly(faceTop);
  }
}
function ice2Logo(c: NoseCtx): void {
  noseDbLogo(c, RAIL_TOP + (ICE.lampY + 0.12 + ICE.screen[0]) / 2, 0.01, 0.3, 1.2);
}
function ice2Lamps(c: NoseCtx): void {
  const { g, o, surf, normal, tAtY } = c;
  for (const e of [-1, 1]) {
    const u = e * ICE.lampU;
    const t = tAtY(u, RAIL_TOP + ICE.lampY);
    const p = surf(t, u);
    const n = normal(t, u);
    const housing = box(0.47, 0.24, 0.02, mat(0x2a2d30, { roughness: 0.4 }), 0, 0, 0);
    housing.position.copy(p).addScaledVector(n, 0.006);
    uprightOn(housing, n);
    g.add(housing);
    const glow = box(0.42, 0.19, 0.012, o.rearOfTrain ? lampMaterial('red', true) : lampMaterial('white', o.frontOfTrain), 0, 0, 0);
    glow.position.copy(p).addScaledVector(n, 0.014);
    uprightOn(glow, n);
    g.add(glow);
    if (e > 0) {
      // The grille: thin blades standing square out of the face, one above another.
      for (let k = -1.5; k <= 1.5; k++) {
        const tg = tAtY(0, RAIL_TOP + ICE.lampY + k * 0.055);
        const ng = normal(tg, 0);
        const slat = box(0.6, 0.012, 0.02, mat(0x3a3e42, { roughness: 0.6 }), 0, 0, 0);
        slat.position.copy(surf(tg, 0)).addScaledVector(ng, 0.01);
        uprightOn(slat, ng);
        g.add(slat);
      }
    }
  }
}
/** A coupled nose's coupler height: centred in the black cut face, which runs from just below the lamps down onto the skirt where the plane slices it. */
function ice2CouplerY(c: NoseCtx): number {
  const { bb, dir, cut, surfRaw, tAtYRaw } = c;
  if (!cut) return bb - 0.2;
  const rr = bb - (RAIL_TOP + ICE.skirtBottom);
  const d = (surfRaw(tAtYRaw(0, RAIL_TOP + ICE.tipY), 0).x - cut.x) * dir;
  const th = d >= rr ? Math.PI / 2 : Math.acos(1 - d / rr);
  const bottom = bb + 0.02 - rr * Math.sin(th);
  return (bottom + cut.y) / 2;
}
/** A coupled nose's coupler head at the cut face; the bar to the other half's is ice2Drawbars. */
function ice2Coupler(c: NoseCtx): void {
  const { g, xF, dir, dark, cut, couplerY } = c;
  if (!cut) return;
  c.coupler = { back: (xF - cut.x) * dir, y: couplerY };
  g.add(box(0.06, 0.38, 0.42, dark, cut.x + dir * 0.03, couplerY, 0));
}
/** The nose's skirt curving in underneath: in section a quarter circle from upright at the nose's bottom edge to level at the skirt's depth. */
function ice2Skirt(c: NoseCtx): void {
  const { g, W, bb, dir, xR, cut, surfRaw, tAtYRaw, frontOnly } = c;
  const iceCut = !!cut;
  const iceCutX = cut ? cut.x : NaN;
  const SKIRT_H = bb - (RAIL_TOP + ICE.skirtBottom);
  const flankX = skirtFlankX(c);
  const { top } = skirtOutline(c, flankX, SKIRT_H, 0);
  const pos: number[] = [];
  const idx: number[] = [];
      const rr = SKIRT_H;
      const ROWS = iceCut ? 24 : 10;
      // At a coupled end the whole skirt hangs from the uncut outline at the tip's height and is
      // sliced by the cut plane: any of it ahead of the plane lies on it.
      const topAt = (u: number) => {
        const q = iceCut ? surfRaw(tAtYRaw(u, RAIL_TOP + ICE.tipY), u) : surfRaw(0, u);
        q.y = bb + 0.02;
        return q;
      };
      if (iceCut) {
        top.forEach((t, i) => {
          if (i === 0 || i === top.length - 1) return;
          const u = -Math.cos(((i - 1) / 24) * Math.PI);
          const q = topAt(u);
          t.x = q.x;
          t.z = THREE.MathUtils.clamp(q.z, -W / 2 + 0.002, W / 2 - 0.002);
        });
      }
      const skirtCut: boolean[] = [];
      const sliced = (q: THREE.Vector3) => {
        if (iceCut && (q.x - (iceCutX - dir * 0.01)) * dir > 0) q.x = iceCutX - dir * 0.01;
        return q;
      };
      // At a cut nose: where each row of the uncut skirt crosses the plane, for trimming.
      const rawSkirt = (u: number, th: number) => {
        const e = 0.002;
        const p0 = topAt(u);
        const pa = topAt(Math.max(-1, u - e));
        const pb = topAt(Math.min(1, u + e));
        const n = new THREE.Vector3(pb.z - pa.z, 0, -(pb.x - pa.x)).normalize();
        const toMid = new THREE.Vector3(xR - dir * 1.0 - p0.x, 0, -p0.z);
        if (n.dot(toMid) < 0) n.negate();
        return p0.addScaledVector(n, rr * (1 - Math.cos(th)));
      };
      const rowEdgeZ = (th: number) => {
        if ((rawSkirt(0, th).x - iceCutX) * dir <= 0) return -1;
        let lo = 0;
        let hi = 1;
        for (let it = 0; it < 30; it++) {
          const m = (lo + hi) / 2;
          if ((rawSkirt(m, th).x - iceCutX) * dir > 0) lo = m;
          else hi = m;
        }
        return Math.abs(rawSkirt(lo, th).z);
      };
      const inward = top.map((t, i) => {
        const a = top[Math.max(0, i - 1)];
        const b = top[Math.min(top.length - 1, i + 1)];
        const n = new THREE.Vector3(b.z - a.z, 0, -(b.x - a.x)).normalize();
        // Pointing in: towards the middle and back from the face.
        const toMid = new THREE.Vector3(xR - dir * 1.0 - t.x, 0, -t.z);
        if (n.dot(toMid) < 0) n.negate();
        return n;
      });
      for (let k = 0; k <= ROWS; k++) {
        const th = (k / ROWS) * (Math.PI / 2);
        const zE = iceCut ? rowEdgeZ(th) : -1;
        top.forEach((t, i) => {
          const q0 = t.clone().addScaledVector(inward[i], rr * (1 - Math.cos(th)));
          const isCut = iceCut && (q0.x - iceCutX) * dir > 0;
          skirtCut.push(isCut);
          const q = sliced(q0);
          // Trimmed exactly to the cut's edge on this row.
          if (isCut && zE > 0) {
            q.x = iceCutX;
            q.z = Math.sign(q.z || 1) * zE;
          }
          pos.push(q.x, bb + 0.02 - rr * Math.sin(th) - 0.02 * (k / ROWS), q.z);
        });
        if (k) for (let i = 1; i < top.length; i++) {
          const a = (k - 1) * top.length + i - 1;
          const L = top.length;
          if (!(skirtCut[a] && skirtCut[a + 1] && skirtCut[a + L] && skirtCut[a + L + 1])) idx.push(a, a + 1, a + L, a + 1, a + L + 1, a + L);
        }
      }
      // Level underneath, filling inside its curve; an end plate where it ends, ahead of the bogie.
      const zEb = iceCut ? rowEdgeZ(Math.PI / 2) : -1;
      const under = top.map((t, i) => {
        const q0 = t.clone().addScaledVector(inward[i], rr);
        if (iceCut && (q0.x - iceCutX) * dir > 0) {
          // Trimmed to the cut's edge, or, where the floor doesn't reach it, just behind.
          if (zEb > 0) return new THREE.Vector3(iceCutX, q0.y, Math.sign(q0.z || 1) * zEb);
          return sliced(q0);
        }
        return q0;
      });
      // The black cut face carried down over the skirt, where it's sliced.
      if (iceCut) {
        const fpos: number[] = [];
        const fidx: number[] = [];
        let rows = 0;
        // Each row's sliced stretch: where the uncut skirt at that depth crosses the plane, by
        // bisection on u across.
        const rawAt = rawSkirt;
        const FR = ROWS;
        for (let k = 0; k <= FR; k++) {
          const th = (k / FR) * (Math.PI / 2);
          const yRow = bb + 0.02 - rr * Math.sin(th) - 0.02 * (k / FR);
          if ((rawAt(0, th).x - iceCutX) * dir <= 0) break;
          let lo = 0;
          let hi = 1;
          for (let it = 0; it < 30; it++) {
            const m = (lo + hi) / 2;
            if ((rawAt(m, th).x - iceCutX) * dir > 0) lo = m;
            else hi = m;
          }
          const zE = Math.abs(rawAt(lo, th).z);
          fpos.push(iceCutX, yRow, -zE, iceCutX, yRow, zE);
          if (rows) fidx.push(2 * rows - 2, 2 * rows - 1, 2 * rows, 2 * rows - 1, 2 * rows + 1, 2 * rows);
          rows++;
        }
        if (rows > 1) {
          const fg = new THREE.BufferGeometry();
          fg.setAttribute('position', new THREE.Float32BufferAttribute(fpos, 3));
          fg.setIndex(fidx);
          fg.computeVertexNormals();
          const fm = mesh(fg, cut!.face.clone());
          frontOnly(fm);
          g.add(fm);
        }
      }
      const ug = new THREE.ShapeGeometry(new THREE.Shape(under.map((q) => new THREE.Vector2(q.x, q.z)))).rotateX(Math.PI / 2).translate(0, bb - rr, 0);
      const whiteD = new THREE.MeshStandardMaterial({ color: ICE.white, roughness: 0.5, side: THREE.DoubleSide });
      const um = mesh(ug, whiteD);
      um.castShadow = false;
      g.add(um);
      g.add(mesh(iceSkirtSection(W / 2 - 0.002, bb + 0.02, rr), whiteD, flankX, 0, 0));
  const m = meshFrom(pos, idx, mat(ICE.white, { roughness: 0.5, side: THREE.DoubleSide }));
  m.receiveShadow = false;
  g.add(m);
}
/** One straight coupler between two halves' cut noses, so it never kinks. */
function ice2Drawbars(cars: Car[]): Drawbar[] {
  return consist.unitCars.flatMap((c, k) => (k < consist.unitCars.length - 1 && c.cabRear && consist.unitCars[k + 1].cabFront ? [{ mesh: mesh(new THREE.BoxGeometry(0.32, 0.28, 1), mat(0x2a2e31, { roughness: 0.8 })), k, inA: cars[k].coupler!.back, inB: cars[k + 1].coupler!.back, y: cars[k].coupler!.y }] : []));
}

export const ICE2: UnitType = { powerSupply: 'overhead', nose: ICE2_NOSE, spec: EMU_SPECS.ice2, form: ice2Formation, cabBody: () => 0.3, ownBogies: true, plainAxles: true, drawbars: ice2Drawbars, endWheelbase: 2.5, build: makeIceCar, doors: (c) => iceLayout(c).doors, single: iceSingle, inset: iceBogieInset };
