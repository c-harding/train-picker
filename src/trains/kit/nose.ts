import * as THREE from 'three';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';
import { bias, bisect, box, flatOn, mat, mesh, meshFrom } from '../../util';
import { RAIL_TOP } from '../../railway';
import { stock } from '../../stock';
import type { Car } from '../types';
import { consist } from '../consist';
import { addSnowplough, archRound, dualLampMaterial, lampMaterial, lampOn, roundedRectGeo, S423_DOOR, SKIRT } from './parts';
import { addDbLogo, addEmblemAt, branded, dbLogo } from './lettering';
import type { SideBuffer } from './buffers';
import { endWheelbase, UNIT_WHEEL_R } from './units';

/**
 * How far a nose's corners are rounded back in plan: as much as the roof's rise, except
 * where the roof is far more arched than the front is rounded (the KISS: planRound).
 */
export const noseRound = () => consist.dim.planRound ?? consist.dim.roofRise;
/** A cab nose: its shape, livery and fittings (buildNose builds it; heights above the ground). */
export interface NoseType {
  /** The body's colour and roughness (default 0.45); the flat flanks' colour if different. */
  body: () => number;
  roughness?: number;
  flank?: number;
  /** How far the cab's eaves stand above the body's. */
  cabRaise?: () => number;
  /** The side profile down the middle (default roundedProfile); the flanks' if different. */
  profile?: (f: NoseFrame) => THREE.Curve<THREE.Vector2>;
  sides?: (f: NoseFrame, mid: THREE.Curve<THREE.Vector2>) => THREE.Curve<THREE.Vector2>;
  /** The roof's section (height over the arch's rise, u from −1 to 1; default a semicircle) and the plan's rounding back at u (default archRound). */
  roof?: (u: number) => number;
  plan?: (u: number, y: number) => number;
  /** How deep the rounding in plan is at height y (default noseRound(): the same at every height); its flanks set back as far. */
  planDepth?: (y: number) => number;
  /** Rounded in plan all the way back to where it meets the body (a semi-ellipse at each height): no flat flanks. */
  semiElliptic?: boolean;
  /** (with halfWidth) No face across the flanks' front edge: the nose's own surface closes it, and near a flat crown the face would show through it. */
  openFlanks?: boolean;
  /**
   * The body's half-width at height y and s behind the nose's tip, if its sides curve in towards
   * the top and bottom or narrow towards the nose: the nose's points across held to it (each
   * height's at its edge, where it meets the flanks). dir: which end it is (+1 the car's front, −1 its rear).
   */
  halfWidth?: (y: number, s: number, dir: number) => number;
  /** Height of the profile's point at height y on the section at u, whose top is hu above the body's bottom (default scaled with the arch). */
  lift?: (f: NoseFrame, y: number, hu: number) => number;
  /** A coupled nose cut off on an upright plane just below height y, its outline carried straight down below the tip at tipY. */
  cut?: { y: number; tipY: number };
  flankStripes?: (c: NoseCtx) => void;
  /** A windscreen set into the nose: builds the surface round it in place of the plain one, and says how far it cuts back the roof at each z. */
  setIn?: (c: NoseCtx) => { roofCut: (z: number) => number };
  front?: (c: NoseCtx) => void;
  /** The driver's door and the like on the flanks just behind the nose. */
  cab?: (c: NoseCtx) => void;
  logo?: (c: NoseCtx) => void;
  lamps?: (c: NoseCtx) => void;
  /** The coupler's height (default 0.2 below the body) and the coupler itself (default couplerHead). */
  couplerY?: (c: NoseCtx) => number;
  coupler?: (c: NoseCtx) => void;
  /** A snowplough: its top, how far ahead of the tip, its colour (default dark). */
  plough?: { top: (c: NoseCtx) => number; ahead?: number; color?: number };
  /** Buffers, side windows and the like, after the plough. */
  extras?: (c: NoseCtx) => void;
  skirt?: (c: NoseCtx) => void;
}

/**
 * Squeezes heights between y0 and y1 down so y1 lands at y0 + k (y1 − y0), smoothly: no change
 * of slope at y0, and the slope at y1 scaled by k (a cubic).
 */
export function smoothSqueeze(y: number, y0: number, y1: number, k: number): number {
  if (y <= y0) return y;
  const D = y1 - y0;
  const t = (y - y0) / D;
  // squeezed hard (below a quarter) the cubic overshoots, rising past k and falling back:
  // instead one that only ever rises, still meeting the unsqueezed part smoothly
  if (k < 0.25) return y0 + D * k * (1 - Math.pow(Math.max(0, 1 - t), 1 / k));
  return y0 + D * (t + 2 * (k - 1) * t * t + (1 - k) * t * t * t);
}
/**
 * As smoothSqueeze, but easing in from no bend, so a straight profile below runs on into it;
 * only ever rising. Its rate of rise eases from 1 to its least over the first part (tau), then holds.
 */
export function gentleSqueeze(y: number, y0: number, y1: number, k: number): number {
  if (y <= y0) return y;
  const D = y1 - y0;
  const t = Math.min(1, (y - y0) / D);
  const tau = Math.min(1, 2 * k);
  const a = (k - 1) / (1 - tau / 2);
  // the integral of the easing: smoothstep over tau, then 1
  const u = Math.min(1, t / tau);
  const eased = t < tau ? tau * (u * u * u - (u * u * u * u) / 2) : tau / 2 + (t - tau);
  return y0 + D * (t + a * eased);
}
/** A side profile squeezed smoothly above height y0 (smoothSqueeze, or gentleSqueeze if gentle). */
export class SqueezeAbove extends THREE.Curve<THREE.Vector2> {
  constructor(
    private base: THREE.Curve<THREE.Vector2>,
    private y0: number,
    private y1: number,
    private k: number,
    private gentle = false,
  ) {
    super();
  }
  getPoint(t: number, target = new THREE.Vector2()): THREE.Vector2 {
    const p = this.base.getPoint(t, target);
    p.y = (this.gentle ? gentleSqueeze : smoothSqueeze)(p.y, this.y0, this.y1, this.k);
    return p;
  }
}

/** A side profile carried straight down (at x) below height y0. */
class StraightBelow extends THREE.Curve<THREE.Vector2> {
  constructor(
    private base: THREE.Curve<THREE.Vector2>,
    private y0: number,
    private x: number,
  ) {
    super();
  }
  getPoint(t: number, target = new THREE.Vector2()): THREE.Vector2 {
    const p = this.base.getPoint(t, target);
    if (p.y < this.y0) p.x = this.x;
    return p;
  }
}

/** What a car tells buildNose about the end it builds. */
/** (roofFrom: how far back from the tip the roof's black over the nose begins, for a nose that draws one; well: the roof's well let on into the flanks, from behind them to `back` from the tip, above y: the flanks there only below it.) */
interface NoseOpts { frontOfTrain: boolean; rearOfTrain: boolean; bogieIn?: number; roofFrom?: number; well?: { back: number; y: number }; flat?: boolean; single?: boolean; skirtTo?: number; stripe?: number[]; skirtBack?: number }
/** A nose's frame: x along the car (dir +1 at the front, −1 at the rear), y up from the ground, z across. */
export interface NoseFrame {
  g: THREE.Group;
  dir: number;
  o: NoseOpts;
  D: typeof consist.dim;
  W: number;
  bb: number;
  /** The tip, where the nose meets the body, its eaves, the roof's rise and the corners' rounding in plan. */
  xF: number;
  xR: number;
  eavesN: number;
  rise: number;
  pr: number;
}
/** A coupled nose cut off on an upright plane at x, below height y; raw is the surface before the cut. */
interface NoseCut { x: number; y: number; face: THREE.MeshStandardMaterial; edgeU: (h: number) => number; raw: (t: number, u: number) => THREE.Vector3 }
/**
 * What meets the coupled car's end squarely at a car's end x (a gangway frame's face, a coupler's
 * head): a group, drawn in g's frame, turned each frame about the end's middle by half the angle
 * between the two cars, so on a curve its face lies flush with theirs (see placeEndSwivels).
 */
export function endSwivel(g: THREE.Object3D, x: number): THREE.Group {
  const pivot = new THREE.Group();
  pivot.position.x = x;
  pivot.userData.endSwivel = true;
  g.add(pivot);
  const inner = new THREE.Group();
  inner.position.x = -x;
  pivot.add(inner);
  return inner;
}
/** What a nose's parts are built on: its outlines and its surface, t up the profile (0–1) and u across (−1–1). */
export interface NoseCtx extends NoseFrame {
  body: THREE.Material;
  glass: THREE.Material;
  dark: THREE.Material;
  /** The flat flanks' outline; the outline down the middle. */
  curve: THREE.Curve<THREE.Vector2>;
  curveMid: THREE.Curve<THREE.Vector2>;
  surf: (t: number, u: number) => THREE.Vector3;
  surfRaw: (t: number, u: number) => THREE.Vector3;
  normal: (t: number, u: number) => THREE.Vector3;
  tAtY: (u: number, y: number) => number;
  tAtYRaw: (u: number, y: number) => number;
  /**
   * A band of the surface from t0(u) to t1(u), u0 to u1, standing out by `out`; its columns spaced
   * as `spacing` has them (where, from u0 to u1, the share s of the way across lies), else evenly
   * round a circle's arc; `cols` of them (else 64).
   */
  patch: (t0: (u: number) => number, t1: (u: number) => number, u0: number, u1: number, out: number, material: THREE.Material, spacing?: (u0: number, u1: number, s: number) => number, cols?: number) => void;
  gridMesh: (rows: number, cols: number, at: (i: number, j: number) => THREE.Vector3, m: THREE.Material) => THREE.Mesh;
  /** Draws only the front of a mesh on the cut face. */
  frontOnly: (mm: THREE.Mesh) => void;
  /** A side stripe from y0 to y1 carried along both flat flanks. */
  flankStripe: (y0: number, y1: number, color: number) => void;
  /** The flat flank's top edge at x; the nose's edge (u = ±1) at height y. */
  flankTopAt: (x: number) => number;
  edgeX: (y: number) => number;
  cut: NoseCut | null;
  couplerY: number;
  /** A coupled nose's coupler head, or its buffers (set by its coupler hook). */
  coupler?: Car['coupler'];
  buffers?: SideBuffer[];
}
/** What a built nose tells its car: how far a set-in windscreen cuts back the roof at each z, and a coupled nose's coupler. */
interface NoseResult { roofCut: ((z: number) => number) | null; coupler?: Car['coupler']; buffers?: SideBuffer[] }

/** The standard nose profile: leaning back from the foot, curving over into the roof. */
function roundedProfile(f: NoseFrame): THREE.Curve<THREE.Vector2> {
  const { xF, xR, bb, eavesN, dir, D } = f;
  const k = D.nose / 1.5;
  return new THREE.CubicBezierCurve(
    new THREE.Vector2(xF, bb),
    new THREE.Vector2(xF - dir * 0.12 * k, bb + (1.5 * (eavesN - bb)) / 2.45),
    new THREE.Vector2(xF - dir * 0.95 * k, eavesN - 0.02),
    new THREE.Vector2(xR, eavesN),
  );
}

/** Builds the current train's cab nose at x = dir·xFace from its nose description. */
export function buildNose(g: THREE.Group, dir: number, xFace: number, o: NoseOpts): NoseResult {
  const nose = consist.unit!.nose;
  const D = consist.dim;
  const W = D.width;
  const bb = D.bodyBottom;
  const f: NoseFrame = { g, dir, o, D, W, bb, xF: dir * xFace, xR: dir * (xFace - D.nose), eavesN: D.eaves + (nose.cabRaise?.() ?? 0), rise: D.roofRise, pr: noseRound() };
  const { xF, xR, eavesN, rise, pr } = f;
  const body = mat(nose.body(), { roughness: nose.roughness ?? 0.45 });
  const dark = mat(0x2a2e31, { roughness: 0.8 });
  const glass = mat(0x2a333c, { roughness: 0.12, metalness: 0.4 });
  const cutSpec = nose.cut && !o.frontOfTrain && !o.rearOfTrain ? nose.cut : null;
  const curve0 = (nose.profile ?? roundedProfile)(f);
  // a cut nose: below the tip the outline carried straight down, so the side panel and the front meet
  const curveMid = cutSpec ? new StraightBelow(curve0, RAIL_TOP + cutSpec.tipY, xF) : curve0;
  const curve = nose.sides ? nose.sides(f, curveMid) : curveMid;
  // flankTopAt takes the highest crossing at x: an outline round a tip crosses some x twice
  /** How far back the nose's flanks start at height y: its rounding in plan's depth there. */
  const depthAt = (y: number) => nose.planDepth?.(y) ?? pr;
  const flankPts = curve.getPoints(600).map((p) => new THREE.Vector2(p.x - dir * depthAt(p.y), p.y));
  const flankTopAt = (x: number) => {
    let top = -Infinity;
    for (let i = 1; i < flankPts.length; i++) {
      const a = flankPts[i - 1];
      const b = flankPts[i];
      if ((a.x - x) * (b.x - x) <= 0 && a.x !== b.x) top = Math.max(top, a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x));
    }
    return top;
  };
  // Side profile extruded across the width, set back by the corner rounding so the body's
  // top corner doesn't stick out past the nose's set-back top
  const profile = new THREE.Shape();
  profile.moveTo(xR - dir * pr, bb);
  for (const p of curve.getPoints(nose.planDepth ? 96 : 24)) profile.lineTo(p.x - dir * depthAt(p.y), p.y);
  profile.closePath();
  const flankMat = nose.flank === undefined ? body : mat(nose.flank, { roughness: 0.5 });
  /**
   * The flanks held to the body's half-width hw(y, s) (s behind the tip): as grids, each side from
   * the outline back to the body, the outline's face (front and top) and the bottom across; at the
   * outline's own points (a ledge in it stays sharp).
   */
  const heldFlank = (hw: NonNullable<NoseType['halfWidth']>): THREE.BufferGeometry => {
    const path = curve as THREE.CurvePath<THREE.Vector2>;
    const line = path.curves?.length ? [...path.curves.map((c) => (c as THREE.LineCurve).v1), (path.curves[path.curves.length - 1] as THREE.LineCurve).v2] : curve.getPoints(200);
    const pts = line.map((p) => new THREE.Vector2(p.x - dir * depthAt(p.y), p.y));
    const xBack = xR - dir * pr;
    const zAt = (x: number, y: number, k: number) => k * hw(y, dir * (xF - x), dir);
    const pos: number[] = [];
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, e: THREE.Vector3, facing: THREE.Vector3) => {
      const flip = b.clone().sub(a).cross(c.clone().sub(a)).dot(facing) < 0;
      for (const v of flip ? [a, c, b, a, e, c] : [a, b, c, a, c, e]) pos.push(v.x, v.y, v.z);
    };
    const V3 = (x: number, y: number, k: number) => new THREE.Vector3(x, y, zAt(x, y, k));
    const [M, K] = [12, 24];
    // (each side: rows up the outline, columns from it back to the body)
    for (const k of [-1, 1]) {
      for (let i = 1; i < pts.length; i++)
        for (let j = 0; j < M; j++) {
          const [a, b] = [pts[i - 1], pts[i]];
          // (above a well let on into the flanks, only from its end forward: none where the outline's behind that)
          const cutX = o.well ? xF - dir * o.well.back : xBack;
          const back = o.well && a.y >= o.well.y - 1e-6 && b.y >= o.well.y - 1e-6 && dir * (cutX - xBack) > 0 ? cutX : xBack;
          const xs = (p: THREE.Vector2, m: number) => {
            const q = dir * (p.x - back) < 0 ? back : p.x;
            return q + ((back - q) * m) / M;
          };
          // (outwards from the section there: across at the sides, up where they come over the shoulders)
          const [x, y, h] = [xs(a, j + 0.5), (a.y + b.y) / 2, 1e-3];
          const out = new THREE.Vector3(0, (-k * (zAt(x, y + h, k) - zAt(x, y - h, k))) / (2 * h), k);
          quad(V3(xs(a, j), a.y, k), V3(xs(a, j + 1), a.y, k), V3(xs(b, j + 1), b.y, k), V3(xs(b, j), b.y, k), out);
        }
    }
    // (the outline's face, across)
    for (let i = 1; i < (nose.openFlanks ? 0 : pts.length); i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      // (away from the flank's inside: forward and up)
      const away = new THREE.Vector3(dir * Math.abs(b.y - a.y), Math.abs(b.x - a.x), 0);
      if (!away.lengthSq()) continue;
      for (let j = 0; j < K; j++) {
        const [k0, k1] = [-1 + (2 * j) / K, -1 + (2 * (j + 1)) / K];
        quad(V3(a.x, a.y, k0), V3(a.x, a.y, k1), V3(b.x, b.y, k1), V3(b.x, b.y, k0), away);
      }
    }
    // (the bottom, across, from the outline's foot back to the body)
    const f0 = pts[0];
    for (let j = 0; j < M; j++)
      for (let q = 0; q < K; q++) {
        const xs = (m: number) => f0.x + ((xBack - f0.x) * m) / M;
        const [k0, k1] = [-1 + (2 * q) / K, -1 + (2 * (q + 1)) / K];
        quad(V3(xs(j), f0.y, k0), V3(xs(j + 1), f0.y, k0), V3(xs(j + 1), f0.y, k1), V3(xs(j), f0.y, k1), new THREE.Vector3(0, -1, 0));
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    return geo;
  };
  if (!nose.semiElliptic) g.add(mesh(nose.halfWidth ? heldFlank(nose.halfWidth) : new THREE.ExtrudeGeometry(profile, { depth: W, bevelEnabled: false, steps: 1 }).translate(0, 0, -W / 2), flankMat));
  const flankStripe = (y0: number, y1: number, color: number) => {
    let poly = [new THREE.Vector2(xR - dir * pr, bb), ...curve.getPoints(48).map((p) => new THREE.Vector2(p.x - dir * pr, p.y))];
    const clip = (pts: THREE.Vector2[], keep: (p: THREE.Vector2) => boolean, y: number) => {
      const out: THREE.Vector2[] = [];
      pts.forEach((a, i) => {
        const b = pts[(i + 1) % pts.length];
        if (keep(a)) out.push(a);
        if (keep(a) !== keep(b)) out.push(new THREE.Vector2(a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y), y));
      });
      return out;
    };
    const m0 = mat(color, { roughness: 0.5, side: THREE.DoubleSide, ...bias(1) });
    poly = clip(poly, (p) => p.y >= y0, y0);
    poly = clip(poly, (p) => p.y <= y1, y1);
    if (poly.length < 3) return;
    const geo = new THREE.ShapeGeometry(new THREE.Shape(poly));
    for (const side of [-1, 1]) {
      const m = mesh(geo.clone().translate(0, 0, side * (W / 2 + 0.004)), m0);
      m.castShadow = false;
      g.add(m);
    }
  };
  // Rounded surface: continues the roof's arch across, and rounds the corners in plan
  const H0 = eavesN - bb;
  let cutX = NaN;
  /** (a cut nose) The surface before the cut: below the tip's height its outline carried straight down. */
  const surfCutRaw = (t: number, u: number) => {
    const q = surfRaw(t, u);
    const yTip = RAIL_TOP + cutSpec!.tipY;
    if (q.y < yTip) q.x = surfRaw(tAtYRaw(u, yTip), u).x;
    return q;
  };
  /** (a cut nose) Where the cut plane crosses the nose at height h: |u| there (0 if it doesn't). */
  const cutEdgeU = (h: number) => {
    if ((surfCutRaw(tAtYRaw(0, h), 0).x - cutX) * dir <= 0) return 0;
    return bisect(0, 1, (u) => (surfCutRaw(tAtYRaw(u, h), u).x - cutX) * dir > 0)[0];
  };
  const surf = (t: number, u: number) => {
    if (!cutSpec || Number.isNaN(cutX)) return surfRaw(t, u);
    const q = surfCutRaw(t, u);
    // what's cut is marked 1 cm behind the plane: patch drops it, or trims it to the edge
    if ((q.x - cutX) * dir > 0) q.x = cutX - dir * 0.01;
    return q;
  };
  // (the surface's height at t on the section at u, as surfRaw has it: the plan's rounding and the
  // cut move it only along and across)
  const yOf = (py: number, u: number) => {
    const hu = H0 + rise * roof(u);
    return nose.lift ? nose.lift(f, py, hu) : bb + ((py - bb) * hu) / H0;
  };
  // (the profile's heights at t = i / 2^TABLE_BITS: bisect's first steps land on them exactly)
  const TABLE_BITS = 12;
  const pyAt = Float64Array.from({ length: 2 ** TABLE_BITS + 1 }, (_, i) => curveMid.getPoint(i / 2 ** TABLE_BITS).y);
  const yp = new THREE.Vector2();
  /** Where the section at u reaches height y: bisect over t as with surf, reading only its height. */
  const tAtYRaw = (u: number, y: number) => {
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      const py = i < TABLE_BITS ? pyAt[mid * 2 ** TABLE_BITS] : curveMid.getPoint(mid, yp).y;
      if (yOf(py, u) < y) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const roof = nose.roof ?? ((u: number) => Math.sqrt(Math.max(0, 1 - u * u)));
  const plan = nose.plan ?? archRound;
  const surfRaw = (t: number, u: number) => {
    const p = curveMid.getPoint(t);
    const hu = H0 + rise * roof(u);
    // semi-elliptic: in plan, at each height, from where the nose meets the body round to its front
    const x = p.x - dir * (nose.semiElliptic ? Math.max(0, (p.x - xR) * dir) : depthAt(p.y)) * plan(u, p.y);
    const yy = nose.lift ? nose.lift(f, p.y, hu) : bb + ((p.y - bb) * hu) / H0;
    // (its half-width where it meets the flanks: its rounding in plan's depth there behind the profile)
    return new THREE.Vector3(x, yy, u * (nose.halfWidth?.(yy, dir * (xF - p.x) + depthAt(p.y), dir) ?? W / 2));
  };
  const normal = (t: number, u: number) => {
    const e = 1e-3;
    const dt = surf(Math.min(1, t + e), u).sub(surf(Math.max(0, t - e), u));
    const du = surf(t, Math.min(1, u + e)).sub(surf(t, Math.max(-1, u - e)));
    const nrm = dt.cross(du).normalize();
    if (nrm.x * dir + nrm.y < 0) nrm.negate();
    return nrm;
  };
  // (surf moves points only along: their heights are surfRaw's)
  const tAtY = tAtYRaw;
  const cutY = cutSpec ? RAIL_TOP + cutSpec.y : NaN;
  if (cutSpec) cutX = surfRaw(tAtY(0, cutY), 0).x;
  const patch = (t0: (u: number) => number, t1: (u: number) => number, u0: number, u1: number, out: number, material: THREE.Material, spacing?: (u0: number, u1: number, s: number) => number, ncols = 64) => {
    // (rows up the outline at most 1/ROWS of all of it apart: finely enough that between them, over
    // the shoulders' tight curve, it sags inside the flanks' edge by well under a millimetre; each
    // column's ends exact however few)
    const ROWS = 96;
    // (across as finely as any roof's arch, so the nose's top edge covers the roof's end at the
    // shoulders; and however narrow, as many columns: its ends, found on each, follow its outline)
    const nu = ncols;
    const th0 = Math.acos(THREE.MathUtils.clamp(u0, -1, 1));
    const th1 = Math.acos(THREE.MathUtils.clamp(u1, -1, 1));
    const pos: number[] = [];
    const idx: number[] = [];
    const cutV: boolean[] = []; // vertices in the cut-off part, ahead of the cut face
    // (each column's u and ends found once)
    const cols = Array.from({ length: nu + 1 }, (_, j) => {
      const u = spacing ? spacing(u0, u1, j / nu) : Math.cos(th0 + ((th1 - th0) * j) / nu);
      return { u, tb: t0(u), te: t1(u) };
    });
    const nt = Math.max(1, Math.ceil(ROWS * Math.max(...cols.map((c) => Math.abs(c.te - c.tb))) - 1e-9));
    const tAt = (i: number, j: number) => cols[j].tb + ((cols[j].te - cols[j].tb) * i) / nt;
    const ahead = (t: number, u: number) => (surfCutRaw(t, u).x - cutX) * dir > 0;
    for (let i = 0; i <= nt; i++) for (let j = 0; j <= nu; j++) cutV.push(!!cutSpec && ahead(tAt(i, j), cols[j].u));
    const isCutAt = (i: number, j: number) => cutV[i * (nu + 1) + j];
    // (the surface at each point; set `out` off it along its outward normal: from its neighbours up
    // and across where the surface is smooth there, the normals of the four cells round it within
    // SMOOTH of each other; else, at a crease, a patch's edge or where neighbours coincide, as
    // normal has it)
    const at = Array.from({ length: (nt + 1) * (nu + 1) }, (_, k) => surf(tAt(Math.floor(k / (nu + 1)), k % (nu + 1)), cols[k % (nu + 1)].u));
    const grid = (i: number, j: number) => at[i * (nu + 1) + j];
    const SMOOTH = Math.cos(THREE.MathUtils.degToRad(0.25));
    const [dt, du] = [new THREE.Vector3(), new THREE.Vector3()];
    /** The unit normal of the grid's cell from (i, j) by di up and dj across (null if it's degenerate). */
    const cellNormal = (i: number, j: number, di: number, dj: number) => {
      dt.subVectors(grid(i + di, j), grid(i, j)).multiplyScalar(di);
      du.subVectors(grid(i, j + dj), grid(i, j)).multiplyScalar(dj);
      const nrm = new THREE.Vector3().crossVectors(dt, du);
      return nrm.lengthSq() < 1e-18 ? null : nrm.normalize();
    };
    const outward = (i: number, j: number) => {
      const inside = i > 0 && i < nt && j > 0 && j < nu;
      const cells = inside ? [cellNormal(i, j, -1, -1), cellNormal(i, j, 1, -1), cellNormal(i, j, 1, 1), cellNormal(i, j, -1, 1)] : [];
      const ok = cells.filter((c): c is THREE.Vector3 => !!c);
      if (ok.length < 4 || ok.some((c, k) => ok.some((d, l) => l > k && c.dot(d) < SMOOTH))) return normal(tAt(i, j), cols[j].u);
      const nrm = ok.reduce((sum, c) => sum.add(c), new THREE.Vector3()).normalize();
      if (nrm.x * dir + nrm.y < 0) nrm.negate();
      return nrm;
    };
    for (let i = 0; i <= nt; i++) {
      for (let j = 0; j <= nu; j++) {
        const [t, u] = [tAt(i, j), cols[j].u];
        let p: THREE.Vector3;
        if (isCutAt(i, j)) {
          // trimmed to where the surface crosses the cut, towards a neighbour that's kept (beside it
          // first, else diagonally: so within the patch), on the plane; with none, just onto the
          // plane (its triangles all cut, and dropped)
          const near = [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1], [i - 1, j - 1], [i - 1, j + 1], [i + 1, j - 1], [i + 1, j + 1]].find(([a, b]) => a >= 0 && a <= nt && b >= 0 && b <= nu && !isCutAt(a, b));
          if (near) {
            const [tn, un] = [tAt(near[0], near[1]), cols[near[1]].u];
            const k = bisect(0, 1, (s) => ahead(t + (tn - t) * s, u + (un - u) * s))[1];
            p = surfCutRaw(t + (tn - t) * k, u + (un - u) * k);
          } else p = surfCutRaw(t, u);
          p.x = cutX;
        } else p = out ? grid(i, j).clone().addScaledVector(outward(i, j), out) : grid(i, j);
        pos.push(p.x, p.y, p.z);
        if (i > 0 && j > 0) {
          const a = (i - 1) * (nu + 1) + (j - 1);
          // (each triangle kept unless wholly cut off: one lying on the plane would fight the cut face)
          for (const tri of [[a, a + 1, a + nu + 1], [a + 1, a + nu + 2, a + nu + 1]]) if (!tri.every((v) => cutV[v])) idx.push(...tri);
        }
      }
    }
    const m0 = material as THREE.MeshStandardMaterial;
    g.add(meshFrom(pos, idx, new THREE.MeshStandardMaterial({ color: m0.color, roughness: m0.roughness, metalness: m0.metalness, emissive: m0.emissive, side: THREE.DoubleSide })));
  };
  const dbl = (m: THREE.Material) => {
    const s0 = m as THREE.MeshStandardMaterial;
    return new THREE.MeshStandardMaterial({
      color: s0.color, roughness: s0.roughness, metalness: s0.metalness, side: THREE.DoubleSide,
      polygonOffset: s0.polygonOffset, polygonOffsetFactor: s0.polygonOffsetFactor, polygonOffsetUnits: s0.polygonOffsetUnits,
    });
  };
  const gridMesh = (rows: number, cols: number, at: (i: number, j: number) => THREE.Vector3, m: THREE.Material) => {
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= rows; i++) {
      for (let j = 0; j <= cols; j++) {
        const q = at(i / rows, j / cols);
        pos.push(q.x, q.y, q.z);
        if (i && j) {
          const a = (i - 1) * (cols + 1) + j - 1;
          idx.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1);
        }
      }
    }
    const mm = meshFrom(pos, idx, dbl(m));
    g.add(mm);
    return mm;
  };
  const frontOnly = (mm: THREE.Mesh) => {
    const n = (mm.geometry.attributes.normal as THREE.BufferAttribute).getX(0);
    (mm.material as THREE.Material).side = n * dir > 0 ? THREE.FrontSide : THREE.BackSide;
  };
  // the cut face is drawn front only (frontOnly), so it's never seen from behind
  const cut: NoseCut | null = cutSpec ? { x: cutX, y: cutY, face: mat(0x15171a, { roughness: 0.7 }), edgeU: cutEdgeU, raw: surfCutRaw } : null;
  const c: NoseCtx = {
    ...f, body, glass, dark, curve, curveMid, surf, surfRaw, normal, tAtY, tAtYRaw, patch, gridMesh, frontOnly, flankStripe, flankTopAt,
    edgeX: (y) => {
      const p = curve.getPoint(tAtY(1, y));
      return p.x - dir * depthAt(p.y);
    },
    cut, couplerY: 0,
  };
  nose.flankStripes?.(c);
  const setIn = nose.setIn?.(c);
  if (!setIn) patch(() => 0, () => 1, -1, 1, 0, body);
  nose.front?.(c);
  nose.cab?.(c);
  nose.logo?.(c);
  nose.lamps?.(c);
  c.couplerY = nose.couplerY?.(c) ?? bb - 0.2;
  (nose.coupler ?? couplerHead)(c);
  if (nose.plough) addSnowplough(g, xF + dir * (nose.plough.ahead ?? 0), dir, nose.plough.top(c), W - 0.6, nose.plough.color === undefined ? dark : mat(nose.plough.color, { roughness: 0.5 }));
  nose.extras?.(c);
  nose.skirt?.(c);
  return { roofCut: setIn?.roofCut ?? null, coupler: c.coupler, buffers: c.buffers };
}

/** An automatic coupler: its shank and head, centred at the nose's coupler height. */
function couplerHead(c: NoseCtx): void {
  const { g, xF, dir, couplerY, dark } = c;
  g.add(box(0.5, 0.28, 0.32, dark, xF + dir * 0.1, couplerY, 0));
  g.add(box(0.12, 0.38, 0.42, dark, xF + dir * 0.33, couplerY, 0));
}

/** Two solid black buffer blocks standing out from the nose, z either side of the middle. */
export function bufferBlocks(c: NoseCtx, z: number, y: number, h: number, w: number): void {
  const { g, W, dir, surf, tAtY } = c;
  const blockMat = mat(0x141517, { roughness: 0.6 });
  for (const e of [-1, 1]) {
    const p = surf(tAtY((e * z) / (W / 2), y), (e * z) / (W / 2));
    g.add(box(0.2, h, w, blockMat, p.x + dir * 0.05, y, e * z));
  }
}

/** Round headlights in black surrounds at ±u (height y(u)), a red tail light inboard of each. */
export function roundLamps(c: NoseCtx, u0: number, y: (u: number) => number): void {
  const { g, o, surf, normal, tAtY } = c;
  for (const u of [-u0, u0]) {
    const lampY = y(u);
    const t = tAtY(u, lampY);
    lampOn(g, surf(t, u).addScaledVector(normal(t, u), -0.012), normal(t, u), 0.16, mat(0x111214, { roughness: 0.4 }));
    lampOn(g, surf(t, u), normal(t, u), 0.11, lampMaterial('white', o.frontOfTrain));
    const u2 = u * 0.82;
    const t2 = tAtY(u2, lampY);
    lampOn(g, surf(t2, u2), normal(t2, u2), 0.06, lampMaterial('red', o.rearOfTrain));
  }
}

/** One round lamp at (t, u) in a black surround of radius r: white at the front of the train, red at the rear. */
export function headTailLamp(c: NoseCtx, u: number, t: number, r: number, lampR: number): void {
  const { g, o, surf, normal } = c;
  const n = normal(t, u);
  lampOn(g, surf(t, u).addScaledVector(n, -0.012), n, r, mat(0x111214, { roughness: 0.4 }));
  lampOn(g, surf(t, u), n, lampR, dualLampMaterial(o.frontOfTrain, o.rearOfTrain));
}

/** The framed emblem on the nose's middle at height y, `out` proud of it, scaled by h. */
export function noseEmblem(c: NoseCtx, y: number, out: number, h: number, color?: number): void {
  const { g, surf, normal, tAtY } = c;
  const t = tAtY(0, y);
  addEmblemAt(g, surf(t, 0).addScaledVector(normal(t, 0), out), normal(t, 0), h, color);
}
export function noseDbLogo(c: NoseCtx, y: number, out: number, h: number, maxW: number, reversed = false, bent = false, ink?: number): void {
  const { surf, normal, tAtY } = c;
  const t = tAtY(0, y);
  if (!bent) {
    addDbLogo(c.g, surf(t, 0).addScaledVector(normal(t, 0), out), normal(t, 0), h, maxW, reversed, ink);
    return;
  }
  const onNose = noseGrid(c, t, y, h, maxW);
  branded(c.g, (g) => bentDbLogo(g, onNose, y, out, h, maxW, reversed, ink));
}
/**
 * Where a point of a logo drawn flat (x across from its middle, at height yy) lies bent round the
 * nose, as far round the surface as it lay across at its own height: the surface's point there and
 * its normal. Found on a grid a centimetre apart over the logo's area at height y (h high, at most
 * maxW wide), between them interpolated: the same for any text, so worked out once per nose.
 */
function noseGrid(c: NoseCtx, t: number, y: number, h: number, maxW: number): (x: number, yy: number) => [THREE.Vector3, THREE.Vector3] {
  const { surf, normal, tAtY } = c;
  // (u for a distance across from the middle, from the arc's length along the surface at that height)
  const N = 200;

  // (which way +u runs, seen from in front: the flat logo's +x is up × the normal)
  const across = new THREE.Vector3(0, 1, 0).cross(normal(t, 0));
  const sign = Math.sign(surf(tAtY(0.1, y), 0.1).sub(surf(t, 0)).dot(across)) || 1;
  const STEP = 0.01;
  const [x0, y0] = [-maxW / 2 - STEP, y - h / 2 - STEP];
  const [nx, ny] = [Math.ceil((maxW + 2 * STEP) / STEP), Math.ceil((h + 2 * STEP) / STEP)];
  const grid: [THREE.Vector3, THREE.Vector3][] = [];
  for (let j = 0; j <= ny; j++) {
    const yy = y0 + j * STEP;
    // (one arc table per row: uAt's for each point along it alike)
    const s = [0];
    for (let i = 1; i <= N; i++) s.push(s[i - 1] + surf(tAtY(i / N, yy), i / N).distanceTo(surf(tAtY((i - 1) / N, yy), (i - 1) / N)));
    for (let i = 0; i <= nx; i++) {
      const d = sign * (x0 + i * STEP);
      const a = Math.abs(d);
      const k0 = s.findIndex((v) => v >= a) - 1;
      const k = Math.min(N - 1, k0 < 0 ? N - 1 : k0);
      const u = Math.sign(d) * Math.min(1, (k + (a - s[k]) / (s[k + 1] - s[k])) / N);
      const tt = tAtY(u, yy);
      grid.push([surf(tt, u), normal(tt, u)]);
    }
  }
  return (x, yy) => {
    const fx = THREE.MathUtils.clamp((x - x0) / STEP, 0, nx - 1e-9);
    const fy = THREE.MathUtils.clamp((yy - y0) / STEP, 0, ny - 1e-9);
    const [i, j] = [Math.floor(fx), Math.floor(fy)];
    const [a, b] = [fx - i, fy - j];
    const corner = (di: number, dj: number, w: number, q: [THREE.Vector3, THREE.Vector3]) => {
      const [p, n] = grid[(j + dj) * (nx + 1) + i + di];
      q[0].addScaledVector(p, w);
      q[1].addScaledVector(n, w);
    };
    const q: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
    corner(0, 0, (1 - a) * (1 - b), q);
    corner(1, 0, a * (1 - b), q);
    corner(0, 1, (1 - a) * b, q);
    corner(1, 1, a * b, q);
    q[1].normalize();
    return q;
  };
}
/** noseDbLogo's logo bent round the nose (see noseGrid), into g. */
function bentDbLogo(g: THREE.Group, onNose: ReturnType<typeof noseGrid>, y: number, out: number, h: number, maxW: number, reversed: boolean, ink?: number): void {
  // Drawn flat facing +z, then each point carried round onto the surface, standing out along its normal there
  const flat = new THREE.Group();
  dbLogo(flat, new THREE.Vector3(), new THREE.Vector3(0, 0, 1), h, stock.emblem, maxW, reversed, ink);
  flat.updateMatrixWorld(true);
  flat.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const geo = new TessellateModifier(0.01, 8).modify((o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld));
    const p = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const [q, n] = onNose(p.getX(i), y + p.getY(i));
      const z = out + p.getZ(i);
      p.setXYZ(i, q.x + n.x * z, q.y + n.y * z, q.z + n.z * z);
    }
    geo.computeVertexNormals();
    g.add(mesh(geo, o.material as THREE.Material));
  });
}

/** Orients m to lie flat on a surface with normal n, kept upright. */
export function uprightOn(m: THREE.Object3D, n: THREE.Vector3): void {
  const xAxis = new THREE.Vector3(0, 1, 0).cross(n).normalize();
  const yAxis = n.clone().cross(xAxis).normalize();
  m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, yAxis, n));
}

/**
 * A panel on the nose's surface from u0 to u1 and height y0 to y1, its corners rounded to
 * radius r measured along the surface, standing out by `out`.
 */
export function roundedNosePanel(c: NoseCtx, u0: number, u1: number, y0: number, y1: number, r: number, out: number, m: THREE.Material): void {
  const { surf, normal, tAtY, gridMesh } = c;
  const arcPerU = (u: number, h: number) => {
    const e = 0.002;
    const a = THREE.MathUtils.clamp(u - e, -1, 1);
    const b = THREE.MathUtils.clamp(u + e, -1, 1);
    return surf(tAtY(b, h), b).distanceTo(surf(tAtY(a, h), a)) / (b - a);
  };
  // rows: ten through each rounded end, so the corners are round, not cut off
  const ER = 10;
  const MR = 12;
  const rr = Math.min(r, (y1 - y0) / 2);
  gridMesh(2 * ER + MR, 24, (a, b) => {
    const i = Math.round(a * (2 * ER + MR));
    const h = i <= ER ? y0 + (rr * i) / ER : i >= ER + MR ? y1 - (rr * (2 * ER + MR - i)) / ER : y0 + rr + ((y1 - y0 - 2 * rr) * (i - ER)) / MR;
    const dy = Math.min(h - y0, y1 - h);
    const inset = dy < r ? r - Math.sqrt(Math.max(0, r * r - (r - dy) ** 2)) : 0;
    const ua = u0 + inset / arcPerU(u0, h);
    const ub = u1 - inset / arcPerU(u1, h);
    const u = ua + (ub - ua) * b;
    const t = tAtY(u, h);
    return surf(t, u).addScaledVector(normal(t, u), out);
  }, m);
}

/**
 * The skirt's outline round the nose: its top along the nose's bottom edge from flankX on one
 * side round the front to the other, its bottom h lower, set forward by `slant` at the flanks;
 * along the flanks as wide as the body at its bottom (narrower than its full width where its
 * sides curve in: see NoseType.halfWidth).
 */
export function skirtOutline(c: NoseCtx, flankX: number, h: number, slant: number): { top: THREE.Vector3[]; bot: THREE.Vector3[] } {
  const { W, bb, dir, xF, surf } = c;
  const hw = (consist.unit?.nose.halfWidth?.(bb, dir * (xF - flankX), dir) ?? W / 2) - 0.002;
  const top: THREE.Vector3[] = [];
  const bot: THREE.Vector3[] = [];
  const push = (x: number, z: number, xb: number) => {
    top.push(new THREE.Vector3(x, bb + 0.02, z));
    bot.push(new THREE.Vector3(xb, bb - h, z));
  };
  push(flankX, -hw, flankX + dir * slant);
  for (let i = 0; i <= 24; i++) {
    const u = -Math.cos((i / 24) * Math.PI); // denser round the corners
    const p = surf(0, u);
    const z = THREE.MathUtils.clamp(p.z, -hw, hw);
    push(p.x, z, p.x);
  }
  push(flankX, hw, flankX + dir * slant);
  return { top, bot };
}

/** Where a skirt along the flanks ends: just ahead of the cab bogie's wheels, or o.skirtBack in from the tip. */
export function skirtFlankX(c: NoseCtx): number {
  const { xF, dir, o } = c;
  return o.skirtBack !== undefined ? xF - dir * o.skirtBack : xF - dir * Math.max(0.3, (o.bogieIn ?? consist.endBogie) - (o.single ? 0 : endWheelbase() / 2) - UNIT_WHEEL_R - 0.1);
}

/**
 * A skirt hanging h from the nose's bottom edge, following its plan round the front and back
 * along both sides to flankX (leaning forward by `slant` there).
 */
export function plainSkirt(c: NoseCtx, h: number, color: number, slant = h * SKIRT.lean, flankX = skirtFlankX(c)): void {
  const { top, bot } = skirtOutline(c, flankX, h, slant);
  const pos: number[] = [];
  const idx: number[] = [];
  top.forEach((t, i) => {
    pos.push(t.x, t.y, t.z, bot[i].x, bot[i].y, bot[i].z);
    if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
  });
  const m = meshFrom(pos, idx, mat(color, { roughness: 0.5, side: THREE.DoubleSide }));
  m.receiveShadow = false;
  c.g.add(m);
}

/** A strip hanging just in front of the skirt from −u0 to u0 across, from the nose's bottom edge down to y. */
export function skirtStrip(c: NoseCtx, u0: number, y: number, m: THREE.Material, shade = true): THREE.Mesh {
  const { g, bb, dir, surf } = c;
  const pos: number[] = [];
  const idx: number[] = [];
  const N = 16;
  for (let i = 0; i <= N; i++) {
    const u = -u0 + (2 * u0 * i) / N;
    const p = surf(0, u);
    pos.push(p.x + dir * 0.004, bb + 0.02, p.z, p.x + dir * 0.004, y, p.z);
    if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const sm = mesh(geo, m);
  if (!shade) {
    sm.castShadow = false;
    sm.receiveShadow = false;
  }
  g.add(sm);
  return sm;
}

/** The 423's and FLIRT's driver's door just behind the nose: its window, as wide as the passenger doors' panes, from winBottom to winTop. */
export function driverDoorWindow(c: NoseCtx, dx: number, winBottom: number, winTop: number): void {
  const { g, W } = c;
  const winH = winTop - winBottom;
  const doorGlass = mat(0x2a333c, { roughness: 0.12, metalness: 0.4, ...bias(4) });
  // depth-biased and clear of the FLIRT's blue band, so it doesn't flicker against it
  const add = flatOn(g, W / 2);
  for (const side of [-1, 1]) add(roundedRectGeo(S423_DOOR.paneW, winH, 0.08), doorGlass, dx, winTop - winH / 2, side, 0.02);
}

/** A hinged door outlined by its seams on both flanks: width w, centred at dx, from y0 to y1. */
export function seamedDoor(c: NoseCtx, dx: number, w: number, y0: number, y1: number, seam: THREE.Material): void {
  const { g, W } = c;
  for (const side of [-1, 1]) {
    const z = side * (W / 2 + 0.01);
    g.add(box(w + 0.03, 0.03, 0.006, seam, dx, y1, z));
    g.add(box(w + 0.03, 0.03, 0.006, seam, dx, y0, z));
    for (const e of [-1, 1]) g.add(box(0.03, y1 - y0, 0.006, seam, dx + (e * w) / 2, (y0 + y1) / 2, z));
  }
}

/** Grab handles either side of a door of width dw centred at dx, len tall centred at y, on both flanks. */
export function grabHandles(c: NoseCtx, dx: number, dw: number, y: number, len: number, m: THREE.Material): void {
  const { g, W } = c;
  for (const side of [-1, 1]) for (const e of [-1, 1]) g.add(box(0.04, len, 0.05, m, dx + e * (dw / 2 + 0.08), y, side * (W / 2 + 0.03)));
}
