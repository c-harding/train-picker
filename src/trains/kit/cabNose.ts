import * as THREE from 'three';
import { bisect, mat, mesh, meshFrom } from '../../util';
import type { CoachLivery } from '../types';
import { RJ_STRIPE_H, RJ_STRIPE_Y } from '../liveries';
import { archRound, lampMaterial, lampOn } from './parts';
import { addEmblemAt } from './lettering';

/** How far back from the front the cab nose meets the roof line (it leans back all the way up). */
export const CAB_NOSE_LEN = 2.7;

/**
 * The Taurus's and the driving trailer's nose profile: from the body's bottom at the tip,
 * xTip, leaning back all the way up (no upright part) to the roof line at xTop.
 */
export function noseCurve(xTip: number, xTop: number, floor: number, eaves: number): THREE.CubicBezierCurve {
  const back = Math.sign(xTop - xTip);
  return new THREE.CubicBezierCurve(
    new THREE.Vector2(xTip, floor),
    new THREE.Vector2(xTip + back * 0.6, floor + 1.0),
    new THREE.Vector2(xTip + back * 1.25, eaves),
    new THREE.Vector2(xTop, eaves),
  );
}

/**
 * A cab nose's rounded surface, facing dir (±1 in x): across the width each profile is `curve`
 * (its side profile, from the tip at t = 0 to the roof line at t = 1) stretched up by the roof
 * arch's height there, so at the top it meets the roof exactly and towards the bottom it flattens
 * out; seen from above its corners are rounded by the same arch, roofRise deep. u runs across, −1
 * to 1.
 */
export interface CabNose {
  g: THREE.Group;
  curve: THREE.CubicBezierCurve;
  dir: 1 | -1;
  W: number;
  /** Where the flat sides end and the roof's arch begins; how far the arch rises. */
  eaves: number;
  roofRise: number;
  surf(t: number, u: number): THREE.Vector3;
  /** The outward normal (numerically). */
  normal(t: number, u: number): THREE.Vector3;
  /** Where on the nose (t) the surface reaches height y, at u across. */
  tAtY(u: number, y: number): number;
  /** The side walls' outline: the curve set back by the corner rounding. */
  sidePoint(t: number): THREE.Vector2;
  /** A patch of the surface over t0..t1 and u0..u1, lifted `out` off it; t0 and t1 may depend on u (e.g. for a level edge). */
  patch(t0: number | ((u: number) => number), t1: number | ((u: number) => number), u0: number, u1: number, out: number, material: THREE.Material): void;
}

export function cabNose(g: THREE.Group, curve: THREE.CubicBezierCurve, o: { dir: 1 | -1; floor: number; eaves: number; roofRise: number; W: number; castShadow: boolean }): CabNose {
  const { dir, floor, roofRise, W } = o;
  const H0 = o.eaves - floor;
  const surf = (t: number, u: number) => {
    const p = curve.getPoint(t);
    const hu = H0 + roofRise * Math.sqrt(Math.max(0, 1 - u * u));
    return new THREE.Vector3(p.x - dir * roofRise * archRound(u), floor + ((p.y - floor) * hu) / H0, (u * W) / 2);
  };
  const normal = (t: number, u: number) => {
    const e = 1e-3;
    const dt = surf(Math.min(1, t + e), u).sub(surf(Math.max(0, t - e), u));
    const du = surf(t, Math.min(1, u + e)).sub(surf(t, Math.max(-1, u - e)));
    const n = dt.cross(du).normalize();
    if (n.x * dir + n.y < 0) n.negate();
    return n;
  };
  const tAtY = (u: number, y: number) => {
    const [lo, hi] = bisect(0, 1, (t) => surf(t, u).y < y);
    return (lo + hi) / 2;
  };
  const sidePoint = (t: number) => {
    const p = curve.getPoint(t);
    return new THREE.Vector2(p.x - dir * roofRise, p.y);
  };
  const patch: CabNose['patch'] = (t0, t1, u0, u1, out, material) => {
    // Across the width, sampled evenly by angle round the arch (like the roof's own segments),
    // not evenly in u: the arch turns sharply near the sides, and even steps in u would leave
    // visible facets there
    const nt = 24;
    const nu = 24;
    const th0 = Math.acos(THREE.MathUtils.clamp(u0, -1, 1));
    const th1 = Math.acos(THREE.MathUtils.clamp(u1, -1, 1));
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= nt; i++) {
      for (let j = 0; j <= nu; j++) {
        const u = Math.cos(th0 + ((th1 - th0) * j) / nu);
        const tb = typeof t0 === 'number' ? t0 : t0(u);
        const te = typeof t1 === 'number' ? t1 : t1(u);
        const t = tb + ((te - tb) * i) / nt;
        const p = surf(t, u).addScaledVector(normal(t, u), out);
        pos.push(p.x, p.y, p.z);
        if (i > 0 && j > 0) {
          const a = (i - 1) * (nu + 1) + (j - 1);
          // (wound to face outwards, whichever way the nose faces)
          if (dir > 0) idx.push(a, a + nu + 1, a + 1, a + 1, a + nu + 1, a + nu + 2);
          else idx.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
        }
      }
    }
    const m = material as THREE.MeshStandardMaterial;
    g.add(meshFrom(pos, idx, new THREE.MeshStandardMaterial({ color: m.color, roughness: m.roughness, metalness: m.metalness, side: THREE.DoubleSide }), o.castShadow));
  };
  return { g, curve, dir, W, eaves: o.eaves, roofRise, surf, normal, tAtY, sidePoint, patch };
}

/** A band from y0 to y1 round the nose: across its surface, and on each side from its outline back to farX(y). */
export function cabNoseBand(n: CabNose, y0: number, y1: number, material: THREE.Material, farX: (y: number) => number): void {
  const edge = (y: number) => n.sidePoint(n.tAtY(1, y)).x;
  const ys = Array.from({ length: 9 }, (_, k) => y0 + ((y1 - y0) * k) / 8);
  const shape = new THREE.Shape([...ys.map((y) => new THREE.Vector2(edge(y), y)), ...ys.reverse().map((y) => new THREE.Vector2(farX(y), y))]);
  for (const side of [-1, 1]) {
    const m = mesh(new THREE.ShapeGeometry(shape).translate(0, 0, side * (n.W / 2 + 0.004)), new THREE.MeshStandardMaterial({ color: (material as THREE.MeshStandardMaterial).color, roughness: 0.5, side: THREE.DoubleSide }));
    m.castShadow = false;
    n.g.add(m);
  }
  n.patch((u) => n.tAtY(u, y0), (u) => n.tAtY(u, y1), -1, 1, 0.006, material);
}

/** Where on the nose curve the windscreen's black band and its glass start (the side windows' bottoms line up with the glass). */
const SCREEN_BAND_T = 0.4;
const SCREEN_GLASS_T = 0.45;
/** Where on the nose curve the top lamp is, above an unlevelled band. */
const TOP_LAMP_T = 0.92;

/**
 * The windscreen in its black band, wrapping round the nose 0.28 m in from the sides (the glass
 * 0.42 m), glassOut off the surface; above it `above` carried on down the nose to the band, as wide
 * as the band or (`aboveFull`) the whole nose. The glass's top level with the eaves: on the plane
 * where the flat sides end and the roof's arch begins; the band's top up the nose to where it meets
 * the roof's arch, or (`levelTop`) level too, as far above the glass as the band's bottom is below it.
 */
/** Where on the nose curve the windscreen's black band ends, unless level (see cabWindscreen). */
const SCREEN_BAND_TOP = 0.86;
/** The windscreen's black band's top at u (see cabWindscreen). */
function screenBandTop(n: CabNose, levelTop: boolean): (u: number) => number {
  if (!levelTop) return () => SCREEN_BAND_TOP;
  const gap = n.curve.getPoint(SCREEN_GLASS_T).y - n.curve.getPoint(SCREEN_BAND_T).y;
  return (u) => n.tAtY(u, n.eaves + gap);
}

export function cabWindscreen(n: CabNose, black: THREE.Material, glass: THREE.Material, glassOut: number, above: THREE.Material, aboveFull = false, levelTop = false): void {
  const bandY = n.curve.getPoint(SCREEN_BAND_T).y;
  const glassY = n.curve.getPoint(SCREEN_GLASS_T).y;
  const uB = (n.W / 2 - 0.28) / (n.W / 2);
  const uG = (n.W / 2 - 0.42) / (n.W / 2);
  const glassTop = (u: number) => n.tAtY(u, n.eaves);
  const bandTop = screenBandTop(n, levelTop);
  n.patch((u) => n.tAtY(u, bandY), bandTop, -uB, uB, 0.012, black);
  n.patch(bandTop, 1, aboveFull ? -1 : -uB, aboveFull ? 1 : uB, 0.008, above);
  n.patch((u) => n.tAtY(u, glassY), glassTop, -uG, uG, glassOut, glass);
}

/**
 * The cab side windows: a contour a fixed distance inside the side panel's outline (the nose curve
 * and the roof line, measured square to it), its bottom level with the windscreen's, reaching
 * `len` back from the corner where the nose meets the side; grown by `grow` all round (for a
 * surround), `out` off the sides.
 */
export function cabSideWindow(n: CabNose, len: number, grow: number, material: THREE.Material, out: number): void {
  const { curve, dir, roofRise } = n;
  const inset = 0.32 - grow;
  const yb = curve.getPoint(SCREEN_GLASS_T).y - grow;
  const xBack = curve.getPoint(1).x - dir * (roofRise + len + grow);
  const r = 0.18;
  const edge: THREE.Vector2[] = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const p = n.sidePoint(t);
    const tan = curve.getTangent(t);
    // outward normal of the outline (away from the body), then step inwards along it
    const len = Math.hypot(tan.x, tan.y) || 1;
    const [nx, ny] = [(dir * Math.abs(tan.y)) / len, Math.abs(tan.x) / len];
    const q = new THREE.Vector2(p.x - nx * inset, p.y - ny * inset);
    // Stop before the back corner: on a short window the flat top of the curve would
    // otherwise run back past it and fold the outline over itself
    if (q.y >= yb && dir * q.x >= dir * xBack + r) edge.push(q);
  }
  if (edge.length < 2) return; // no room for a side window: a very short cab
  const yt = edge[edge.length - 1].y; // = roof line − inset
  const shape = new THREE.Shape();
  shape.moveTo(xBack, yb + r);
  shape.quadraticCurveTo(xBack, yb, xBack + dir * r, yb);
  shape.lineTo(edge[0].x, yb);
  for (const p of edge) shape.lineTo(p.x, p.y);
  shape.lineTo(xBack + dir * r, yt);
  shape.quadraticCurveTo(xBack, yt, xBack, yt - r);
  shape.closePath();
  const m0 = material as THREE.MeshStandardMaterial;
  for (const side of [-1, 1]) {
    const m = mesh(new THREE.ShapeGeometry(shape, 8).translate(0, 0, side * (n.W / 2 + out)), new THREE.MeshStandardMaterial({ color: m0.color, roughness: 0.3, side: THREE.DoubleSide }));
    m.castShadow = false;
    n.g.add(m);
  }
}

/**
 * Lamps: white headlights low in the corners (lampU across) and one above the windscreen, red tail
 * lights beside the low ones; and the emblem lying flat on the nose, centred between the low
 * lights and the Railjet's bright stripe. The top lamp as far up the nose from the windscreen's band
 * (levelTop: see cabWindscreen) as from the band's top up the nose curve otherwise.
 */
export function cabNoseLamps(n: CabNose, lampU: number, white: THREE.Material, tail: THREE.Material, levelTop = false): void {
  const { g, surf, normal, tAtY } = n;
  for (const u of [-lampU, lampU]) {
    lampOn(g, surf(0.12, u), normal(0.12, u), 0.09, white);
    lampOn(g, surf(0.12, u * 0.78), normal(0.12, u * 0.78), 0.06, tail);
  }
  // (measured up the middle of the nose)
  const arc = (t0: number, t1: number) => {
    let d = 0;
    for (let i = 0; i < 32; i++) d += surf(t0 + ((t1 - t0) * i) / 32, 0).distanceTo(surf(t0 + ((t1 - t0) * (i + 1)) / 32, 0));
    return d;
  };
  const band = screenBandTop(n, levelTop)(0);
  const [lo, hi] = bisect(band, 1, (t) => arc(band, t) < arc(SCREEN_BAND_TOP, TOP_LAMP_T));
  const tl = (lo + hi) / 2;
  lampOn(g, surf(tl, 0), normal(tl, 0), 0.08, white);
  const te = tAtY(0, (surf(0.12, 0).y + RJ_STRIPE_Y - RJ_STRIPE_H / 2) / 2);
  addEmblemAt(g, surf(te, 0).addScaledVector(normal(te, 0), 0.006), normal(te, 0), 0.6);
}

/**
 * The driving trailer's cab nose at the rear (towards −x), shaped like the locomotive's and
 * rounded across to continue the roof's arch, with the Railjet bands carried round it.
 * Returns its cab side window's length.
 */
export function buildCabNose(
  g: THREE.Group,
  o: { xEnd: number; cabStart: number; floor: number; eaves: number; roofRise: number; bodyW: number; glass: THREE.Material; windowEnd: number; livery: CoachLivery },
): number {
  const { xEnd, cabStart, floor, eaves, roofRise, bodyW: W } = o;
  const red = mat(o.livery.lower, { roughness: 0.4 });
  const anth = mat(o.livery.red, { roughness: 0.5 });
  const bright = mat(o.livery.stripe, { roughness: 0.45 });
  const black = mat(0x111214, { roughness: 0.4 });
  // The side window's back edge 1.1 m in from the corner, or short of the next door or passenger window
  const windowLen = Math.min(1.1, o.windowEnd - (cabStart + roofRise));
  const n = cabNose(g, noseCurve(xEnd, cabStart, floor, eaves), { dir: -1, floor, eaves, roofRise, W, castShadow: false });
  // Solid nose: the side outline extruded across the width
  const profile = new THREE.Shape();
  profile.moveTo(cabStart + roofRise, floor);
  for (let i = 0; i <= 24; i++) profile.lineTo(n.sidePoint(i / 24).x, n.sidePoint(i / 24).y);
  profile.closePath();
  g.add(mesh(new THREE.ExtrudeGeometry(profile, { depth: W, bevelEnabled: false }).translate(0, 0, -W / 2), red));
  n.patch(0, 1, -1, 1, 0, red);

  // The coach's bands carried round the nose
  const greyTop = RJ_STRIPE_Y - RJ_STRIPE_H / 2;
  const toCab = () => cabStart + roofRise + 0.02;
  cabNoseBand(n, floor, greyTop, anth, toCab);
  cabNoseBand(n, greyTop, greyTop + RJ_STRIPE_H, bright, toCab);
  // The roof stripe carries on down to the windscreen's black band
  cabWindscreen(n, black, mat(0x0f1a24, { roughness: 0.15, metalness: 0.3 }), 0.02, anth);
  // A black surround, with the glass inside as the passenger windows'
  cabSideWindow(n, windowLen, 0.07, black, 0.008);
  cabSideWindow(n, windowLen, 0, o.glass, 0.014);
  // At the train's rear only the tail lights are lit
  cabNoseLamps(n, 0.72, lampMaterial('white', false), lampMaterial('red', true));
  return windowLen;
}
