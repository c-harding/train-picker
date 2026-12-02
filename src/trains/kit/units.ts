import * as THREE from 'three';
import { box, mat } from '../../util';
import { CENTRE_RAIL, POSITIVE_RAIL, RAIL_TOP, THIRD_RAIL } from '../../railway';
import type { Car, CarEnds, CarSpec, CoachCar, CoachType, DoorCar, Lead, Panto, UnitCar, UnitType } from '../types';
import { consist } from '../consist';
import { addWheels } from './wheels';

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
/** Gap between the cab faces of two coupled units (each automatic coupler sticks out 0.35 m). */
export const UNIT_GAP = 0.7;
/** The multiple units' wheel radius (850 mm wheels). */
export const UNIT_WHEEL_R = 0.425;

/**
 * How `n` FLIRT cars are formed into units (front first): up to 6 cars, one unit; beyond that,
 * rankedUnits with unit lengths ranked 6, 3, 4, 5 best to worst, unless another RANK is given.
 */
export function flirtUnits(n: number, RANK: Record<number, number> = { 6: 0, 3: 1, 4: 2, 5: 3 }): number[] {
  if (n <= 6) return [n];
  return rankedUnits(n, RANK);
}

/**
 * `n` cars formed into units of the sizes RANK lists (rank 0 best), judged by their
 * worst unit first, then the next-worst and so on (then the fewest units); longer units in front.
 */
export function rankedUnits(n: number, RANK: Record<number, number>): number[] {
  const sizes = Object.keys(RANK).map(Number).sort((a, b) => b - a);
  const worstFirst = (u: number[]) => u.map((x) => RANK[x]).sort((a, b) => b - a);
  const better = (a: number[], b: number[]) => {
    const ra = worstFirst(a);
    const rb = worstFirst(b);
    for (let i = 0; i < Math.min(ra.length, rb.length); i++) if (ra[i] !== rb[i]) return ra[i] < rb[i];
    return ra.length < rb.length;
  };
  let best: number[] | null = null;
  const search = (left: number, max: number, acc: number[]) => {
    if (left === 0) {
      if (!best || better(acc, best)) best = [...acc];
      return;
    }
    for (const len of sizes) if (len <= max && len <= left) search(left - len, len, [...acc, len]);
  };
  search(n, sizes[0], []);
  return best ?? [n];
}

/**
 * How `n` cars are formed into units (front first). Up to 5 cars: one unit. From 6:
 * ceil(n / 4) units of 4 or 3 cars, longer units in front.
 */
export function unitsOfFour(n: number): number[] {
  if (n <= 5) return [n];
  const k = Math.ceil(n / 4);
  const fours = n - 3 * k;
  return Array.from({ length: k }, (_, i) => (i < fours ? 4 : 3));
}
/**
 * Per type: the body (heights, nose length, gap at the joints, width), how much longer an
 * end car is than a middle car to fit the cab, and the cab-end bogie centre in from the car's front face.
 */
export const EMU_SPECS = {
  s423: { dim: { bodyBottom: RAIL_TOP + 0.76, eaves: RAIL_TOP + 3.45, roofRise: 0.35, nose: 1.5, jointGap: 0.6, width: 3.0 }, cabExtra: 2.78, endBogie: 3.1 },
  // the FLIRT's nose: the 423's shape and gradient, scaled to its lower side
  flirt: { dim: { bodyBottom: RAIL_TOP + 1.0, eaves: RAIL_TOP + 3.55, roofRise: 0.6, nose: (1.5 * 2.3) / 2.45, jointGap: 0.6, width: 2.88 }, cabExtra: 4.1, endBogie: 3.6 },
  // LINT 54: each car has a cab
  lint: { dim: { bodyBottom: RAIL_TOP + 1.0, eaves: RAIL_TOP + 3.4, roofRise: 0.4, nose: (1.5 * 2.4) / 2.45, jointGap: 0.6, width: 2.93 }, cabExtra: 3.0, endBogie: 3.3 },
  // Desiro ML: body bottom over the bogies (the low floor between them: DESIRO_ML.skirt)
  desiro: { dim: { bodyBottom: RAIL_TOP + 1.0, eaves: RAIL_TOP + 3.44, roofRise: 0.35, nose: 2.0, jointGap: 0.7, width: 2.82 }, cabExtra: 1.45, endBogie: 4.1 },
  // Allegra: the roof's arch from the driver's door top, red up to ALLEGRA_GREY_FROM and grey above
  allegra: { dim: { bodyBottom: RAIL_TOP + 0.84, eaves: RAIL_TOP + 2.83, roofRise: 0.82, planRound: 0 /* its nose rounds in plan by its own semi-ellipse */, nose: 1.37 /* where the flat side starts */, jointGap: 0.6, width: 2.65 }, cabExtra: 1.6, endBogie: 3.0 },
  // U-Bahn C2: end cars 19.55 m to the cab's face, bogie centres 12 m apart on every car; the
  // nose well rounded in plan, running back to the cab door's back edge
  ubahn: { dim: { bodyBottom: RAIL_TOP + 0.9, eaves: RAIL_TOP + 3.24 /* the roof's curve coming right down to the doors' tops */, roofRise: 0.36, planRound: 0.6, nose: 1.78, jointGap: 0.6, width: 2.9 }, cabExtra: 0.75, endBogie: 19.55 - 3.4 - 12 },
  // U-Bahn A: the cab's face 0.225 m beyond the 18.0 m car, bogie centres 12 m apart; the front
  // upright, rounded only at its corners in plan
  ubahna: { dim: { bodyBottom: RAIL_TOP + 0.55, eaves: RAIL_TOP + 3.2, roofRise: 0.35, planRound: 0.45, nose: 0.02, jointGap: 0.6, width: 2.9 }, cabExtra: 0.225, endBogie: 18.225 - 3.4 - 12 },
  // 1973 tube stock: 2.629 m wide over the body panels and
  // 2.888 m tall, the sides 2.19 m up to the shoulders and the roof arching over from there; the
  // driving motor car's body 17.473 m over its ends, the others' 17.676 m, 232 mm between cars (a
  // car's length reaching halfway across: its body's and half that at each gangway); its cab end's
  // bogie centre 3.073 m in from its face; the front upright, its corners a little rounded in plan
  tube73: { dim: { bodyBottom: RAIL_TOP + 0.67, eaves: RAIL_TOP + 2.19, roofRise: 2.888 - 2.19, planRound: 0.269 /* the cab front's corners' setback (tube73's CAB_PLAN_DEPTH) */, nose: 0.02, jointGap: 0.232, width: 2.629 }, cabExtra: 17.473 - 17.676 - 0.232 / 2, endBogie: 3.073 },
  // 481: each car's end bogie 14.30 m from the shared one; the fronts nearly upright, rounded at the corners
  // Innsbruck's Flexity tram: 2.4 m wide, 3.5 m high over its roof
  // equipment, its floor 320 mm over the rails; its end bogies 4.31 m in from the noses
  // Munich's R2.2: upright sides, a flat roof (2.30 m wide, 3.39 m high over its roof equipment; the eaves an estimate)
  munichr: { dim: { bodyBottom: RAIL_TOP + 0.28, eaves: RAIL_TOP + 2.9, roofRise: 0.12, planRound: 0.3 /* how far its noses' flanks reach back behind them, its corners' rounding varying with height (see the R2.2's rPlanDepth) */, nose: 0.32 + 0.12, jointGap: 0.85 /* the gangways (the drawing, about) */, width: 2.3 }, cabExtra: 0, endBogie: 4.7 },
  flexity: { dim: { bodyBottom: RAIL_TOP + 0.2, eaves: RAIL_TOP + 3.26, roofRise: 0.12 /* a flat roof, only its edges rounded: its top 3.38 m up */, planRound: 0.76 /* the nose's rounding in plan (see FX.noseShape) */, nose: flexityNoseDepth() /* the nose's top behind its tip */, jointGap: 0.36, width: 2.4 }, cabExtra: 0, endBogie: 4.31 },
  s481: { dim: { bodyBottom: RAIL_TOP + 0.85, eaves: RAIL_TOP + 3.48, roofRise: 0.1 /* a flat roof, only its edges rounded */, planRound: 0.35, nose: 0.45, jointGap: 0.6, width: 3.14 }, cabExtra: 0, endBogie: 18.05 - 14.3 },
  // ICE 2: a long nose sloping up from a low tip, rounded in plan
  ice2: { dim: { bodyBottom: RAIL_TOP + 0.9 /* the white's bottom; the grey skirt below */, eaves: RAIL_TOP + 3.44, roofRise: 0.4 /* the power car's and trailer's; the intermediate cars': ICE.coachRoof */, planRound: 0.35, nose: 3.0 /* the flat slope 2.0 m, then 1.0 m rounding over into the roof */, jointGap: 0.6, width: 3.07 }, cabExtra: 0, endBogie: 4.4 },
  // ICE L: a flat roof rounded at its edges; a short, nearly upright front
  icel: { dim: { bodyBottom: RAIL_TOP + 1.06 /* the locomotive's sides reach lower: ICL.locoBottom */, eaves: RAIL_TOP + 3.02 /* the sides' tops */, roofRise: 0.93, planRound: 0.4, nose: 1.6 /* far enough back for the lean to round over into the roof without steepening first */, jointGap: 0.6, width: 3.0 }, cabExtra: 0, endBogie: 4.9 },
  // KISS: the upper deck's roof about a semicircle up from the upper windows' bottom (the eaves)
  kiss: { dim: { bodyBottom: RAIL_TOP + 0.85, eaves: RAIL_TOP + 3.25, roofRise: 1.35, planRound: 0.45, nose: 2.4, jointGap: 0.7, width: 2.8 }, cabExtra: 1.2, endBogie: 5.0 },
};

/** A multiple unit's `form`: n cars as coupled units of the sizes `units(n)` gives. */
export const unitRun = (units: (n: number) => number[]) => (n: number, L: number) => unitCars(units(n), L);

/** Pantographs either side of the unit's middle (folded ahead, raised behind); a railcar's at its ends. */
export const MIDDLE_PANTOS = (i: number, m: number): [Panto, Panto] => [m === 1 ? 'folded' : i === Math.ceil(m / 2) ? 'raised' : null, m === 1 ? 'raised' : i === Math.floor(m / 2) - 1 ? 'folded' : null];

/**
 * Cars for units of the current type (front first): middle cars L long, end cars longer to
 * fit the cab (a one-car unit is a double-ended railcar); pantographs by the type's rule.
 */
export function unitCars(units: number[], L: number): CarSpec[] {
  const u = consist.unit!;
  // shunting ends: which end of the ui-th unit, a two-car one, is its shunting end
  const twos = units.map((m, ui) => (m === 2 ? ui : -1)).filter((ui) => ui >= 0);
  const pairFlat = (ui: number): 'front' | 'rear' => {
    if (units.length === 1) return 'rear';
    const fromBack = twos.length - 1 - twos.indexOf(ui);
    // an odd one left over at the front: its shunting end at the rear too, so the train never
    // leads with a shunting end
    if (fromBack === twos.length - 1 && twos.length % 2 === 1) return 'rear';
    return fromBack % 2 === 0 ? 'front' : 'rear';
  };
  const pantos = consist.powerSupply === 'overhead' ? u.pantos : undefined;
  /** Whether the ui-th unit has its cabs at its front and its rear: both, unless coupled back to back in a pair (see pairedUnits). */
  const cabsOf = (ui: number): [boolean, boolean] => {
    if (!u.pairedUnits || (units.length % 2 === 1 && ui === units.length - 1)) return [true, true];
    return ui % 2 === 0 ? [true, false] : [false, true];
  };
  return units.flatMap((m, ui) =>
    Array.from({ length: m }, (_, i) => {
      const [pantoFront, pantoRear] = pantos?.(i, m) ?? [null, null];
      const [cabFront, cabRear] = [i === 0 && cabsOf(ui)[0], i === m - 1 && cabsOf(ui)[1]];
      return {
        len: L + (cabFront ? consist.cabExtra : 0) + (cabRear ? consist.cabExtra : 0),
        cabFront,
        cabRear,
        flatFront: !!u.shuntingEnds && m === 2 && i === 0 && pairFlat(ui) === 'front',
        flatRear: !!u.shuntingEnds && m === 2 && i === m - 1 && pairFlat(ui) === 'rear',
        pantoFront,
        pantoRear,
      };
    }),
  );
}

/** The body's extent along a car (local x): from the rear cab / joint to the front cab / joint. */
export function unitBody(c: { len: number; cabFront: boolean; cabRear: boolean }): [number, number] {
  const D = consist.dim;
  return [-c.len / 2 + (c.cabRear ? D.nose : D.jointGap / 2), c.len / 2 - (c.cabFront ? D.nose : D.jointGap / 2)];
}

/** The passenger part of the body (local x): the body less the cab sections. */
export function unitSaloon(c: { len: number; cabFront: boolean; cabRear: boolean }): [number, number] {
  const [xa, xb] = unitBody(c);
  return [xa + (c.cabRear ? consist.cabBody : 0), xb - (c.cabFront ? consist.cabBody : 0)];
}
/** The car's passenger door centres (local x), rear first: the type's own, or evenly spread along the saloon, about one per 5 m (at most three). */
export function unitDoors(c: DoorCar): number[] {
  const own = consist.unit?.doors;
  if (own) return own(c);
  const [pa, pb] = unitSaloon(c);
  const n = THREE.MathUtils.clamp(Math.round((pb - pa) / 4.9), 1, 3);
  const pitch = (pb - pa) / n;
  return Array.from({ length: n }, (_, i) => pa + pitch * (i + 0.5));
}

/** Wheelbase of a cab car's outer bogie (the shared Jacobs bogies' is 2.7 m). */
export const endWheelbase = () => consist.unit?.endWheelbase ?? 2.2;

/**
 * (U-Bahn) Lays out a car's side from its windows (see ubahnLayout): the gaps fixed, the
 * window width whatever fills the saloon exactly, with the number of doors that brings it
 * nearest `target` (never under 1 m).
 */
export function windowLayout(
  c: CarEnds,
  o: { margin: [number, number]; doorW: number; gap: number; pillar: number; endRatio: (cab: boolean) => number; target: number; doors?: number },
): { doors: number[]; windows: { x: number; w: number }[] } {
  const [pa0, pb0] = unitSaloon(c);
  const pa = pa0 + (c.cabRear ? o.margin[0] : o.margin[1]);
  const pb = pb0 - (c.cabFront ? o.margin[0] : o.margin[1]);
  const D = o.doorW;
  const gap = o.gap;
  const P = o.pillar;
  const er = o.endRatio(c.cabRear);
  const ef = o.endRatio(c.cabFront);
  const widthFor = (n: number) => (pb - pa - n * D - 2 * n * gap - (n - 1) * P) / (er + ef + 2 * (n - 1));
  let n = 1;
  for (let k = 2; k <= 8; k++) if (widthFor(k) >= 1.0 && Math.abs(widthFor(k) - o.target) < Math.abs(widthFor(n) - o.target)) n = k;
  if (o.doors) n = o.doors; // a set number of doors, the windows widened to suit
  const w = Math.max(0.2, widthFor(n));
  const doors: number[] = [];
  const windows: { x: number; w: number }[] = [];
  let x = pa;
  windows.push({ x: x + (er * w) / 2, w: er * w });
  x += er * w + gap;
  for (let i = 0; i < n; i++) {
    if (i) {
      windows.push({ x: x + w / 2, w }, { x: x + w + P + w / 2, w });
      x += 2 * w + P + gap;
    }
    doors.push(x + D / 2);
    x += D + gap;
  }
  windows.push({ x: x + (ef * w) / 2, w: ef * w });
  return { doors, windows };
}

/** A bogie's (or single axle's) centre, in from the car's end: a cab's face or the gangway end. */
export function bogieInset(c: CarEnds, front: boolean): number {
  return consist.unit?.inset?.(c, front) ?? consist.endBogie;
}

/**
 * A multiple unit's lead measurements, from its cars: its body width, the front car's length, and the widest
 * bogie spacing of all its cars and coaches (middle cars span joint to joint, end cars cab
 * bogie to joint).
 */
export function unitLead(u: UnitType, cars: UnitCar[], coaches: CoachCar[], coachType?: CoachType): Lead {
  const halfSpacing = Math.max(
    ...cars.map((c) => (c.len - (c.cabFront || u.ownBogies ? bogieInset(c, true) : 0) - (c.cabRear || u.ownBogies ? bogieInset(c, false) : 0)) / 2),
    ...coaches.map((c) => coachType!.pivot!(c.len)),
  );
  return { width: consist.dim.width, length: cars[0].len, bogieSpacing: 2 * halfSpacing, bufferSetback: 0 };
}

/**
 * A unit car's running gear: the type's own bogies, single axles, or a bogie under each cab end
 * (each end, with ownBogies) and a shared Jacobs bogie at an articulated car's rear joint. Returns the Car.
 */
export function unitRunningGear(g: THREE.Group, c: UnitCar, dark: THREE.Material): Car {
  const xs: number[] = [];
  // Where the body stands clear of the bogie frames, a bolster from the frames' tops up to its bottom
  const bb = consist.dim.bodyBottom;
  const frameTop = RAIL_TOP + UNIT_WHEEL_R + 0.12 + 0.21;
  const frameZ = consist.wheelZ + 0.22;
  const bolster = (cx: number) => {
    if (bb - frameTop > 0.02) g.add(box(0.8, bb - frameTop + 0.02, 2 * frameZ + 0.14, dark, cx, (frameTop + bb) / 2, 0));
  };
  /**
   * What turns with a bogie (or single axle) at x: its frames and collector shoes, in a group
   * placeTrain turns to the track there as it does the wheels (radius Infinity: not spun).
   */
  const turning: THREE.Object3D[] = [];
  const onTrack = (x: number) => {
    const b = new THREE.Group();
    b.position.set(x, 0, 0);
    Object.assign(b.userData, { axleX: x, side: 1, offZ: 0, follow: true, radius: Infinity });
    g.add(b);
    turning.push(b);
    return b;
  };
  // Third rail: a collector shoe each side of each bogie or single axle (in its group, b), pressing up
  // against its underside (London's positive rail: riding on its top)
  const shoe = (b: THREE.Group, side: number) => {
    if (consist.powerSupply === 'fourRail') {
      const P = POSITIVE_RAIL;
      const z0 = frameZ + 0.07;
      const z1 = P.off + 0.04;
      b.add(box(0.08, 0.05, z1 - z0, dark, 0, P.top + 0.06, (side * (z0 + z1)) / 2));
      b.add(box(0.32, 0.03, 0.12, mat(0x55595d, { metalness: 0.5, roughness: 0.5 }), 0, P.top + 0.015, side * P.off));
      // hung from the bogie: up from the beam's inner end to the frame's underside, and down from the beam to the shoe
      const frameBottom = RAIL_TOP + UNIT_WHEEL_R + 0.12 - 0.21;
      b.add(box(0.08, frameBottom - (P.top + 0.035) + 0.01, 0.06, dark, 0, (P.top + 0.035 + frameBottom) / 2, side * (z0 + 0.03)));
      b.add(box(0.06, 0.03, 0.06, dark, 0, P.top + 0.03 + 0.005, side * P.off));
      return;
    }
    const T = THIRD_RAIL;
    const z0 = frameZ + 0.07;
    const z1 = T.off - 0.04;
    b.add(box(0.08, 0.06, z1 - z0, dark, 0, T.bottom + 0.03, (side * (z0 + z1)) / 2));
    b.add(box(0.32, 0.03, 0.12, mat(0x55595d, { metalness: 0.5, roughness: 0.5 }), 0, T.bottom - 0.015, side * T.off));
    // hung from the bogie: up from the beam's inner end to the frame's underside
    const frameBottom = RAIL_TOP + UNIT_WHEEL_R + 0.12 - 0.21;
    if (frameBottom > T.bottom) b.add(box(0.08, frameBottom - T.bottom + 0.01, 0.06, dark, 0, (T.bottom + frameBottom) / 2, side * (z0 + 0.03)));
  };
  // Centre rail (four-rail): a shoe under the bogie's middle riding on its top, hung from a beam
  // across between the frames
  const centreShoe = (b: THREE.Group) => {
    const top = CENTRE_RAIL.top;
    const beamY = RAIL_TOP + UNIT_WHEEL_R + 0.12 - 0.21 - 0.03;
    b.add(box(0.32, 0.03, 0.12, mat(0x55595d, { metalness: 0.5, roughness: 0.5 }), 0, top + 0.015, 0));
    b.add(box(0.08, 0.06, 2 * frameZ, dark, 0, beamY, 0));
    if (beamY - 0.03 > top + 0.03) b.add(box(0.06, beamY - 0.03 - (top + 0.03), 0.06, dark, 0, (beamY - 0.03 + top + 0.03) / 2, 0));
  };
  const bogie = (cx: number, wheelbase: number) => {
    xs.push(cx + wheelbase / 2, cx - wheelbase / 2);
    const b = onTrack(cx);
    for (const side of [-1, 1]) {
      b.add(box(wheelbase + 0.9, 0.42, 0.14, dark, 0, RAIL_TOP + UNIT_WHEEL_R + 0.12, side * frameZ));
      if (consist.powerSupply === 'thirdRail' || consist.powerSupply === 'fourRail') shoe(b, side);
    }
    if (consist.powerSupply === 'fourRail') centreShoe(b);
    bolster(cx);
  };
  // A single axle: an axle box each side with a spring and a hanger up to the body
  const singleAxle = (x: number) => {
    xs.push(x);
    const hub = RAIL_TOP + UNIT_WHEEL_R;
    const b = onTrack(x);
    for (const side of [-1, 1]) {
      b.add(box(0.36, 0.3, 0.14, dark, 0, hub, side * frameZ));
      // a leaf spring along the top and a hanger up to the body, unless plainAxles
      if (!consist.unit?.plainAxles) {
        g.add(box(1.2, 0.12, 0.14, dark, x, hub + 0.24, side * frameZ));
        if (bb - hub - 0.3 > 0.02) g.add(box(0.12, bb - hub - 0.3 + 0.02, 0.14, dark, x, (hub + 0.3 + bb) / 2, side * frameZ));
      }
      if (consist.powerSupply === 'thirdRail' || consist.powerSupply === 'fourRail') shoe(b, side);
    }
  };
  // ownBogies: not articulated, a bogie near each end of every car
  const own = !!consist.unit?.ownBogies;
  const ownFront = c.cabFront || own;
  const ownRear = c.cabRear || own;
  const inFront = bogieInset(c, true);
  const inRear = bogieInset(c, false);
  const gear = consist.unit?.bogies?.(c, (x) => bogie(x, endWheelbase()));
  if (gear) {
    const { wheels } = xs.length ? addWheels(g, xs, false, undefined, UNIT_WHEEL_R) : { wheels: [] as THREE.Object3D[] };
    return { obj: g, offset: c.offset, wheels: [...wheels, ...turning], rods: [], pivot: (gear.front + gear.back) / 2, pivotFront: gear.front, pivotBack: gear.back };
  }
  const single = !!consist.unit?.single?.(c);
  if (single) {
    singleAxle(c.len / 2 - inFront);
    singleAxle(-(c.len / 2 - inRear));
  }
  else {
    if (ownFront) bogie(c.len / 2 - inFront, endWheelbase());
    if (ownRear) bogie(-(c.len / 2 - inRear), endWheelbase());
    else bogie(-c.len / 2, 2.7);
  }
  const { wheels } = addWheels(g, xs, false, undefined, UNIT_WHEEL_R);

  const pivotFront = ownFront ? c.len / 2 - inFront : c.len / 2;
  const pivotBack = ownRear ? c.len / 2 - inRear : c.len / 2;
  return { obj: g, offset: c.offset, wheels: [...wheels, ...turning], rods: [], pivot: (pivotFront + pivotBack) / 2, pivotFront, pivotBack };
}
