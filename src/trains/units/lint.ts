import * as THREE from 'three';
import { letterFont } from '../../wallLetters';
import { box, flatOn, mat, mesh } from '../../util';
import { stock } from '../../stock';
import type { Car, CarEnds, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { BRB, DARK_GREY } from '../liveries';
import { curveRoofEnd, roundedRect, SKIRT } from '../kit/parts';
import { addFittedLetters } from '../kit/lettering';
import { bogieInset, EMU_SPECS, UNIT_WHEEL_R, unitBody, unitDoors, unitRun, unitRunningGear, unitSaloon } from '../kit/units';
import { buildNose, type NoseCtx, noseEmblem, type NoseType, plainSkirt, roundLamps, skirtStrip } from '../kit/nose';

/** BRB LINT livery: white sides, blue along the top and a blue skirt below the body, red doors (heights above the body bottom). */
const LINT_LIVERY = { white: 0xffffff, red: 0xd2232a, topStripe: 2.28 };
/** Bottom of the LINT's side windows (outside the doors), above the body bottom. */
const LINT_WIN_BOTTOM = 1.08;
/** The LINT's passenger doors' width, including the red frame. */
const LINT_DOOR_W = 1.65;
/** The LINT's roof stripe: the dark grey of the 423's skirt. */
const LINT_ROOF_GREY = DARK_GREY;
/**
 * The LINT's front: the dividing line's height round the front (above the body bottom;
 * on the flanks it rises diagonally to the cab window's back corner), and the half-width
 * (as a fraction) of the black panel under the windscreen and of the white panel above
 * the line, up to the windscreen.
 */
const LINT_FRONT = { line: 0.68, screenBottom: LINT_WIN_BOTTOM, screenU: 0.72, blackU: 0.72, whiteU: 0.72 }; // all as wide as the windscreen

/** How `n` LINT cars are formed into sets (front first): two-car sets, and a single car if odd. */
function lintUnits(n: number): number[] {
  return [...Array(Math.floor(n / 2)).fill(2), ...(n % 2 ? [1] : [])];
}
const LINT_NOSE: NoseType = {
  body: () => BRB.blue,
  flank: LINT_LIVERY.white,
  flankStripes: (c) => c.flankStripe(c.bb + LINT_LIVERY.topStripe, c.D.eaves, BRB.blue),
  front: lintFront,
  logo: (c) => noseEmblem(c, lintLine(c).panelMid(0.56), 0.01, 0.42, BRB.blue),
  lamps: (c) => roundLamps(c, 0.56, lintLine(c).panelMid),
  couplerY: (c) => c.bb,
  plough: { top: (c) => c.bb - 0.05, color: BRB.blue },
  extras: lintSideWindows,
  skirt: lintSkirt,
};

/**
 * A LINT car's doors and cab bogies, by the Desiro ML's rules: two doors at 38% / 62% of
 * the car's length, never over a wheel nor the skirt's diagonal ends. A cab's bogie moves
 * out to make room, then the doors move in; failing that, one door in the middle.
 */
function lintLayout(c: CarEnds): { doors: number[]; insetFront: number; insetRear: number } {
  const half = c.len / 2;
  const dh = LINT_DOOR_W / 2;
  const reach = (wb: number) => wb / 2 + UNIT_WHEEL_R + 0.1 + 0.5 * SKIRT.lean; // the skirt's cut-out, and its diagonal
  const minIn = 2.2 / 2 + 0.45 + 0.3;
  // Nearest a door's edge may come to each end: inside the cab bogie at its least inset,
  // or the shared bogie at the joint
  const limit = (cab: boolean) => (cab ? half - minIn - reach(2.2) : half - reach(2.7));
  const insetFor = (cab: boolean, doorEdge: number) => (cab ? Math.max(minIn, Math.min(consist.endBogie, half - doorEdge - reach(2.2))) : consist.endBogie);
  const d0 = Math.max(-0.117 * c.len, -limit(c.cabRear) + dh);
  const d1 = Math.min(0.117 * c.len, limit(c.cabFront) - dh);
  if (d1 - d0 >= LINT_DOOR_W + 2 * 0.43 + 1.0) return { doors: [d0, d1], insetFront: insetFor(c.cabFront, d1 + dh), insetRear: insetFor(c.cabRear, -d0 + dh) };
  return { doors: [0], insetFront: insetFor(c.cabFront, dh), insetRear: insetFor(c.cabRear, dh) };
}

/**
 * A BRB LINT car: white sides with a blue stripe along the top and blue skirts below,
 * an arched blue roof with a diesel equipment box on it, and red doors.
 */
function makeLintCar(c: UnitCar, index: number): Car {
  const c0 = c;
  const D = consist.dim;
  const L = LINT_LIVERY;
  const g = new THREE.Group();
  const W = D.width;
  const onSide = flatOn(g, W / 2);
  const white = mat(L.white, { roughness: 0.5 });
  const blue = mat(BRB.blue, { roughness: 0.45 });
  const dark = mat(0x34383c, { roughness: 0.7 });
  const glass = mat(0x1a2128, { roughness: 0.15, metalness: 0.3, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const [xa, xb] = unitBody(c);
  const bodyL = xb - xa;
  const mid = (xa + xb) / 2;
  const bb = D.bodyBottom;
  // At a cab the flat sides stop where the nose's flanks begin (set back by the rounding)
  const sa = c.cabRear ? xa + D.roofRise : xa;
  const sb = c.cabFront ? xb - D.roofRise : xb;
  const sideMid = (sa + sb) / 2;

  // Body: white, with the blue top stripe laid over it, and an arched blue roof
  g.add(box(sb - sa, D.eaves - bb, W, white, sideMid, (bb + D.eaves) / 2, 0));
  const stripeMat = mat(BRB.blue, { roughness: 0.45, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  g.add(box(sb - sa + 0.01, D.eaves - bb - L.topStripe, W + 0.012, stripeMat, sideMid, (bb + L.topStripe + D.eaves) / 2, 0));
  const roof = new THREE.CylinderGeometry(W / 2, W / 2, bodyL, 48, 1, false, 0, Math.PI)
    .rotateZ(Math.PI / 2)
    .scale(1, D.roofRise / (W / 2), 1);
  if (c.cabFront) curveRoofEnd(roof, bodyL / 2, -1, W / 2, D.roofRise);
  if (c.cabRear) curveRoofEnd(roof, -bodyL / 2, 1, W / 2, D.roofRise);
  g.add(mesh(roof, blue, mid, D.eaves, 0));
  // A grey stripe along the middle of the roof, as wide as the windscreen (and carried
  // over the nose to it): a narrower arc of the same roof, a touch above it
  {
    const c = LINT_FRONT.screenU;
    const r0 = W / 2 + 0.006;
    const stripe = new THREE.CylinderGeometry(r0, r0, bodyL, 32, 1, true, Math.acos(c), Math.acos(-c) - Math.acos(c))
      .rotateZ(Math.PI / 2)
      .scale(1, D.roofRise / (W / 2), 1);
    if (c0.cabFront) curveRoofEnd(stripe, bodyL / 2, -1, W / 2, D.roofRise);
    if (c0.cabRear) curveRoofEnd(stripe, -bodyL / 2, 1, W / 2, D.roofRise);
    const sm = mesh(stripe, mat(LINT_ROOF_GREY, { roughness: 0.55 }), mid, D.eaves, 0);
    sm.castShadow = false;
    g.add(sm);
  }
  // Diesel equipment in a box on the roof, mid-car, its top level with the roof's crown:
  // it shows only where the arched roof falls away to the sides
  const boxH = D.roofRise;
  g.add(box(Math.min(4, bodyL * 0.3), boxH, 1.8, mat(0x55595e, { roughness: 0.7 }), mid, D.eaves + D.roofRise - boxH / 2 + 0.002, 0));
  // Engine and tanks under the floor
  g.add(box(bodyL * 0.45, 0.5, W - 0.5, dark, mid, bb - 0.25, 0));
  // Blue skirt panels hanging below the body along both sides, hiding the underfloor
  // equipment; cut away round the bogies (wheels plus a little clearance)
  {
    const SKIRT_H = 0.5;
    const gaps: [number, number][] = [];
    const around = (cx: number, wheelbase: number) => gaps.push([cx - wheelbase / 2 - UNIT_WHEEL_R - 0.1, cx + wheelbase / 2 + UNIT_WHEEL_R + 0.1]);
    if (c.cabFront) around(c.len / 2 - bogieInset(c, true), 2.2);
    if (c.cabRear) around(-(c.len / 2 - bogieInset(c, false)), 2.2);
    else around(-c.len / 2, 2.7);
    if (!c.cabFront) around(c.len / 2, 2.7); // the next car's shared bogie
    gaps.sort((p, q) => p[0] - q[0]);
    // Spans between the bogies; an end next to a bogie is diagonal (as on the Railjet),
    // one at the body's end square
    let from = sa;
    let fromDiag = false;
    const spans: [number, number, boolean, boolean][] = [];
    for (const [g0, g1] of gaps) {
      if (g0 > from) spans.push([from, Math.min(g0, sb), fromDiag, g0 < sb]);
      if (g1 > from) [from, fromDiag] = [g1, true];
    }
    if (from < sb) spans.push([from, sb, fromDiag, false]);
    const skirtMat = mat(BRB.blue, { roughness: 0.5, side: THREE.DoubleSide });
    const slant = SKIRT_H * SKIRT.lean;
    const top = bb + 0.02; // tucked just up behind the body's bottom edge
    for (const [a, b, diagA, diagB] of spans) {
      if (b - a < 2 * slant + 0.3) continue;
      const shape = new THREE.Shape([
        new THREE.Vector2(a, top),
        new THREE.Vector2(b, top),
        new THREE.Vector2(b - (diagB ? slant : 0), bb - SKIRT_H),
        new THREE.Vector2(a + (diagA ? slant : 0), bb - SKIRT_H),
      ]);
      // One piece across the train, flush with both sides: closed at its ends and along the
      // bottom (no shadows: they'd streak)
      const m = mesh(new THREE.ExtrudeGeometry(shape, { depth: W - 0.004, bevelEnabled: false }).translate(0, 0, -(W / 2 - 0.002)), skirtMat);
      m.castShadow = false;
      m.receiveShadow = false;
      g.add(m);
    }
  }

  // Red sliding doors, with tall windows
  const doors = unitDoors(c);
  const doorW = LINT_DOOR_W;
  const doorTop = bb + L.topStripe - 0.07; // just under the top stripe
  const doorBottom = bb - 0.25; // halfway down the skirt
  const red = mat(L.red, { roughness: 0.45, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  for (const x of doors) {
    for (const side of [-1, 1]) {
      g.add(box(doorW, doorTop - doorBottom, 0.012, red, x, (doorBottom + doorTop) / 2, side * (W / 2 + 0.012)));
      g.add(box(0.025, doorTop - doorBottom, 0.016, dark, x, (doorBottom + doorTop) / 2, side * (W / 2 + 0.016)));
      // Door windows almost the full height of the door, with the same margin top and bottom
      const paneTop = doorTop - 0.17;
      const paneBottom = doorBottom + 0.17;
      for (const dx of [-0.41, 0.41]) {
        const geo = new THREE.ShapeGeometry(roundedRect(0.5, paneTop - paneBottom, 0) as THREE.Shape, 6);
        if (side < 0) geo.rotateY(Math.PI);
        g.add(mesh(geo, glass, x + dx, (paneTop + paneBottom) / 2, side * (W / 2 + 0.024)));
      }
    }
  }

  // Big windows in the white, from just under the top stripe, between the doors and
  // ends; between the doors (the low-floor part) they come down lower
  const winTop = bb + L.topStripe - 0.06;
  const winBottom = bb + LINT_WIN_BOTTOM;
  const winBottomLow = bb + 0.71;
  const [pa, pb] = unitSaloon(c);
  // After the LINT 54 (cabEnd from the nose tip, jointEnd from the joint): each gap gets
  // as many windows as fit best at about the target width, filling it exactly
  const WIN = { target: 1.71, pillar: 0.34, doorGap: 0.43, cabEnd: 3.2 - D.nose, jointEnd: 0.84 - D.jointGap / 2 };
  const edges = [
    c.cabRear ? xa + WIN.cabEnd : pa + WIN.jointEnd,
    ...doors.flatMap((x) => [x - doorW / 2 - WIN.doorGap, x + doorW / 2 + WIN.doorGap]),
    c.cabFront ? xb - WIN.cabEnd : pb - WIN.jointEnd,
  ];
  for (let i = 0; i < edges.length; i += 2) {
    const [a, b] = [edges[i], edges[i + 1]];
    const span = b - a;
    if (span < 0.6) continue;
    const n = Math.max(1, Math.round((span + WIN.pillar) / (WIN.target + WIN.pillar)));
    const w = (span - (n - 1) * WIN.pillar) / n;
    const bottom = doors.length > 1 && i === 2 ? winBottomLow : winBottom; // the middle span: between the doors
    for (let k = 0; k < n; k++) {
      for (const side of [-1, 1]) {
        onSide(new THREE.ShapeGeometry(roundedRect(w, winTop - bottom, 0) as THREE.Shape, 6), glass, a + w / 2 + k * (w + WIN.pillar), (winTop + bottom) / 2, side, 0.012);
      }
    }
  }

  // Lettering between the door and the nose (at each cab end), in blue, centred in
  // the white strip between the skirt and the windows
  const clear = doorW / 2 + 0.3;
  const spans: [number, number][] = [];
  if (c.cabFront) spans.push([doors[doors.length - 1] + clear, xb - 0.3]);
  if (c.cabRear) spans.push([xa + 0.3, doors[0] - clear]);
  const m = mat(BRB.blue, { roughness: 0.5 });
  for (const [a, b] of spans) addFittedLetters(g, letterFont(), stock.lettering, a, b, { cap: 0.26, minCap: 0.14, tracking: 0.12, mid: (bb + winBottom) / 2, z: W / 2 + 0.014, m });

  if (c.cabFront) buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false, bogieIn: bogieInset(c, true) });
  if (c.cabRear) buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index), bogieIn: bogieInset(c, false) });
  return unitRunningGear(g, c, dark);
}


/**
 * The LINT's dividing line: a plane, level across the train, through the cab side windows'
 * bottom edges, which run diagonally from the back corner (level with the passenger windows'
 * bottoms) down to the nose's edge at LINT_FRONT.line; round the front it dips lower in the
 * middle, where the nose reaches further forward.
 */
function lintLine(c: NoseCtx) {
  const { bb, dir, surf, edgeX } = c;
  const winY0 = bb + LINT_WIN_BOTTOM;
  const winY1 = bb + LINT_LIVERY.topStripe - 0.06;
  const winBackX = edgeX(winY1) - dir * 0.12;
  const lineLowY = bb + LINT_FRONT.line;
  const lineLowX = edgeX(lineLowY);
  const lineY = (x: number) => winY0 + ((lineLowY - winY0) * (x - winBackX)) / (lineLowX - winBackX);
  /** Where the dividing line crosses the nose surface at u. */
  const tLine = (u: number) => {
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 30; k++) {
      const m = (lo + hi) / 2;
      const p = surf(m, u);
      if (p.y < lineY(p.x)) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  };
  /** The white panel's middle at u, between the line and the windscreen. */
  const panelMid = (u: number) => (surf(tLine(u), u).y + bb + LINT_FRONT.screenBottom) / 2;
  return { winY1, winBackX, lineLowY, lineY, tLine, panelMid };
}
function lintFront(c: NoseCtx): void {
  const { bb, dir, glass, curve, surf, tAtY, patch, edgeX } = c;
  const { winY1, tLine } = lintLine(c);
    // Blue above the dividing line, with the windscreen; below it white at the outer corners
    // and black in the middle, under the windscreen
    const F = LINT_FRONT;
    // Its top edge: a plane through the cab side windows' front top corners, square to
    // the nose's slope there (seen from the side, a line at right angles to the front)
    const t0 = tAtY(1, winY1);
    const tan = curve.getTangent(t0);
    const P0 = new THREE.Vector2(edgeX(winY1) - dir * 0.12, winY1);
    const screenTop = (u: number) => {
      let lo = 0;
      let hi = 1;
      for (let k = 0; k < 30; k++) {
        const m = (lo + hi) / 2;
        const p = surf(m, u);
        if ((p.x - P0.x) * tan.x + (p.y - P0.y) * tan.y < 0) lo = m;
        else hi = m;
      }
      return (lo + hi) / 2;
    };
    patch((u) => tAtY(u, bb + LINT_FRONT.screenBottom), screenTop, -F.screenU, F.screenU, 0.012, glass);
    patch(screenTop, () => 1, -F.screenU, F.screenU, 0.008, mat(LINT_ROOF_GREY, { roughness: 0.55 })); // the roof's grey stripe, down to the windscreen
    const below = tLine;
    const whiteMat = mat(LINT_LIVERY.white, { roughness: 0.5 });
    patch(() => 0, below, -1, -F.blackU, 0.006, whiteMat);
    patch(() => 0, below, F.blackU, 1, 0.006, whiteMat);
    patch(() => 0, below, -F.blackU, F.blackU, 0.006, mat(0x141517, { roughness: 0.6 }));
    // Above the line, up to the windscreen: white in the centre (the lights and logo
    // go on it), blue at the edges
    patch(below, (u) => tAtY(u, bb + LINT_FRONT.screenBottom), -F.whiteU, F.whiteU, 0.006, whiteMat);
}
function lintSideWindows(c: NoseCtx): void {
  const { g, W, dir, edgeX } = c;
  const { winY1, winBackX, lineLowY, lineY } = lintLine(c);
    // Cab side window on each flank, in a black surround: a square back edge where the
    // nose's slope reaches the top, its front edge following the slope a little in from
    // it, and the dividing line as its bottom edge
    const y1 = winY1;
    const backX = winBackX;
    const yLow = lineLowY;
    const outline = (inset: number) => {
      const bx = backX + dir * inset;
      const pts = [new THREE.Vector2(bx, lineY(bx) + inset), new THREE.Vector2(bx, y1 - inset)];
      const N = 40;
      let prev: THREE.Vector2 | null = null;
      for (let i = 0; i <= N; i++) {
        const y = y1 - inset - ((y1 - inset - yLow) * i) / N;
        const p = new THREE.Vector2(edgeX(y) - dir * (0.12 + inset), y);
        if (p.y < lineY(p.x) + inset) {
          if (prev) {
            // Where the front edge crosses the (inset) dividing line
            const f = (prev.y - lineY(prev.x) - inset) / (prev.y - lineY(prev.x) - (p.y - lineY(p.x)));
            pts.push(prev.clone().lerp(p, f));
          }
          break;
        }
        pts.push(p);
        prev = p;
      }
      return new THREE.Shape(pts);
    };
    const surround = mat(0x111214, { roughness: 0.5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const pane = mat(0x2a333c, { roughness: 0.12, metalness: 0.4, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    for (const side of [-1, 1]) {
      for (const [inset, m0, out] of [[0, surround, 0.008], [0.06, pane, 0.012]] as const) {
        const m = mesh(new THREE.ShapeGeometry(outline(inset)), m0, 0, 0, side * (W / 2 + out));
        m.castShadow = false;
        g.add(m);
      }
    }
}
function lintSkirt(c: NoseCtx): void {
  const { bb } = c;
  plainSkirt(c, 0.5, BRB.blue);
  // The black under the windscreen carried on down the skirt
  skirtStrip(c, LINT_FRONT.blackU, bb - 0.5, mat(0x141517, { roughness: 0.6, side: THREE.DoubleSide }), false);
}

export const LINT: UnitType = { powerSupply: null, nose: LINT_NOSE, spec: EMU_SPECS.lint, form: unitRun(lintUnits), build: makeLintCar, doors: (c) => lintLayout(c).doors, inset: (c, front) => lintLayout(c)[front ? 'insetFront' : 'insetRear'] };
