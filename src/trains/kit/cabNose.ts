import * as THREE from 'three';
import { mat, mesh, meshFrom } from '../../util';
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
 * The driving trailer's cab nose at the rear (towards −x), shaped like the locomotive's and
 * rounded across to continue the roof's arch, with the Railjet bands carried round it.
 * Returns its cab side window's length.
 */
export function buildCabNose(
  g: THREE.Group,
  o: { xEnd: number; cabStart: number; floor: number; eaves: number; roofRise: number; bodyW: number; glass: THREE.Material; windowEnd: number; livery: CoachLivery },
): number {
  const { xEnd, cabStart, floor, eaves, roofRise, bodyW } = o;
  const W = bodyW;
  const red = mat(o.livery.lower, { roughness: 0.4 });
  const anth = mat(o.livery.red, { roughness: 0.5 });
  const bright = mat(o.livery.stripe, { roughness: 0.45 });
  // The side window's back edge 1.1 m in from the corner, or short of the next door or passenger window
  const windowLen = Math.min(1.1, o.windowEnd - (cabStart + roofRise));
  const black = mat(0x111214, { roughness: 0.4 });
  const curve = noseCurve(xEnd, cabStart, floor, eaves);
  // Solid nose: the side profile extruded across the width
  const profile = new THREE.Shape();
  // side walls: the curve set back by the corner rounding (roofRise)
  profile.moveTo(cabStart + roofRise, floor);
  for (const p of curve.getPoints(24)) profile.lineTo(p.x + roofRise, p.y);
  profile.closePath();
  g.add(mesh(new THREE.ExtrudeGeometry(profile, { depth: W, bevelEnabled: false }).translate(0, 0, -W / 2), red));

  // Rounded surface (continues the roof arch, flattening towards the bottom)
  const H0 = eaves - floor;
  const surf = (t: number, u: number) => {
    const p = curve.getPoint(t);
    const hu = H0 + roofRise * Math.sqrt(Math.max(0, 1 - u * u));
    return new THREE.Vector3(p.x + roofRise * archRound(u), floor + ((p.y - floor) * hu) / H0, (u * W) / 2);
  };
  const normal = (t: number, u: number) => {
    const e = 1e-3;
    const dt = surf(Math.min(1, t + e), u).sub(surf(Math.max(0, t - e), u));
    const du = surf(t, Math.min(1, u + e)).sub(surf(t, Math.max(-1, u - e)));
    const n = dt.cross(du).normalize();
    if (-n.x + n.y < 0) n.negate(); // outwards: towards −x and up
    return n;
  };
  const tAtY = (u: number, y: number) => {
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 30; k++) {
      const mid = (lo + hi) / 2;
      if (surf(mid, u).y < y) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const patch = (t0: (u: number) => number, t1: (u: number) => number, u0: number, u1: number, out: number, material: THREE.Material) => {
    const nt = 24;
    const nu = 24;
    const th0 = Math.acos(THREE.MathUtils.clamp(u0, -1, 1));
    const th1 = Math.acos(THREE.MathUtils.clamp(u1, -1, 1));
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= nt; i++) {
      for (let j = 0; j <= nu; j++) {
        const u = Math.cos(th0 + ((th1 - th0) * j) / nu); // evenly by angle round the arch
        const tb = t0(u);
        const t = tb + ((t1(u) - tb) * i) / nt;
        const p = surf(t, u).addScaledVector(normal(t, u), out);
        pos.push(p.x, p.y, p.z);
        if (i > 0 && j > 0) {
          const a = (i - 1) * (nu + 1) + (j - 1);
          idx.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
        }
      }
    }
    const m = material as THREE.MeshStandardMaterial;
    g.add(meshFrom(pos, idx, new THREE.MeshStandardMaterial({ color: m.color, roughness: m.roughness, metalness: m.metalness, side: THREE.DoubleSide })));
  };
  patch(() => 0, () => 1, -1, 1, 0, red);

  // Bands carried round the nose: on the sides out to the curve, across the front
  const greyTop = RJ_STRIPE_Y - RJ_STRIPE_H / 2;
  const band = (y0: number, y1: number, material: THREE.Material) => {
    const edge = (y: number) => curve.getPoint(tAtY(1, y)).x + roofRise;
    const pts: THREE.Vector2[] = [];
    for (let k = 0; k <= 8; k++) pts.push(new THREE.Vector2(edge(y0 + ((y1 - y0) * k) / 8), y0 + ((y1 - y0) * k) / 8));
    pts.push(new THREE.Vector2(cabStart + roofRise + 0.02, y1), new THREE.Vector2(cabStart + roofRise + 0.02, y0));
    const shape = new THREE.Shape(pts);
    for (const side of [-1, 1]) {
      const m = mesh(
        new THREE.ShapeGeometry(shape).translate(0, 0, side * (W / 2 + 0.004)),
        new THREE.MeshStandardMaterial({ color: (material as THREE.MeshStandardMaterial).color, roughness: 0.5, side: THREE.DoubleSide }),
      );
      m.castShadow = false;
      g.add(m);
    }
    patch((u) => tAtY(u, y0), (u) => tAtY(u, y1), -1, 1, 0.006, material);
  };
  band(floor, greyTop, anth);
  band(greyTop, greyTop + RJ_STRIPE_H, bright);

  // Windscreen in a black band, at the same points on the curve as the locomotive's
  const bandY = curve.getPoint(0.4).y;
  const glassY = curve.getPoint(0.45).y;
  const uB = (W / 2 - 0.28) / (W / 2);
  const uG = (W / 2 - 0.42) / (W / 2);
  patch((u) => tAtY(u, bandY), () => 0.86, -uB, uB, 0.012, black);
  patch(() => 0.86, () => 1, -uB, uB, 0.008, anth); // the roof stripe carries on down to the black band
  // Dark windscreen glass, as the locomotive's
  patch((u) => tAtY(u, glassY), () => 0.82, -uG, uG, 0.02, mat(0x0f1a24, { roughness: 0.15, metalness: 0.3 }));
  // Cab side windows: a contour a fixed distance inside the side panel's outline, its bottom
  // level with the windscreen's; a black surround with the glass inside
  const sideWindow = (grow: number, material: THREE.Material, out: number) => {
    const inset = 0.32 - grow;
    const yb = glassY - grow;
    const xBack = cabStart + roofRise + windowLen + grow;
    const r = 0.18;
    const edge: THREE.Vector2[] = [];
    for (let i = 0; i <= 60; i++) {
      const t = i / 60;
      const p = curve.getPoint(t);
      const tan = curve.getTangent(t);
      let nx = -Math.abs(tan.y); // outward normal of the outline: towards −x and up
      let ny = Math.abs(tan.x);
      const len = Math.hypot(nx, ny) || 1;
      nx /= len;
      ny /= len;
      const q = new THREE.Vector2(p.x + roofRise - nx * inset, p.y - ny * inset);
      if (q.y >= yb && q.x <= xBack - r) edge.push(q); // stop before the back corner
    }
    if (edge.length < 2) return; // no room for a side window: a very short cab
    const yt = edge[edge.length - 1].y;
    const shape = new THREE.Shape();
    shape.moveTo(xBack, yb + r);
    shape.quadraticCurveTo(xBack, yb, xBack - r, yb);
    shape.lineTo(edge[0].x, yb);
    for (const p of edge) shape.lineTo(p.x, p.y);
    shape.lineTo(xBack - r, yt);
    shape.quadraticCurveTo(xBack, yt, xBack, yt - r);
    shape.closePath();
    const m0 = material as THREE.MeshStandardMaterial;
    for (const side of [-1, 1]) {
      const m = mesh(
        new THREE.ShapeGeometry(shape, 8).translate(0, 0, side * (W / 2 + out)),
        new THREE.MeshStandardMaterial({ color: m0.color, roughness: 0.3, side: THREE.DoubleSide }),
      );
      m.castShadow = false;
      g.add(m);
    }
  };
  sideWindow(0.07, black, 0.008);
  // in the passenger windows' glass
  sideWindow(0, o.glass, 0.014);

  // White headlights low in the corners and above the windscreen, red tail lights beside the
  // low ones; at the train's rear only the tail lights are lit
  const white = lampMaterial('white', false);
  const tail = lampMaterial('red', true);
  for (const u of [-0.72, 0.72]) {
    lampOn(g, surf(0.12, u), normal(0.12, u), 0.09, white);
    lampOn(g, surf(0.12, u * 0.78), normal(0.12, u * 0.78), 0.06, tail);
  }
  lampOn(g, surf(0.92, 0), normal(0.92, 0), 0.08, white);
  // Emblem below the bright red stripe, centred between it and the low lights
  const te = tAtY(0, (surf(0.12, 0).y + RJ_STRIPE_Y - RJ_STRIPE_H / 2) / 2);
  addEmblemAt(g, surf(te, 0).addScaledVector(normal(te, 0), 0.006), normal(te, 0), 0.6); // lying flat on the sloping nose
  return windowLen;
}
