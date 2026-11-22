import * as THREE from 'three';
import { flatOn, mat } from '../../util';
import { RAIL_TOP } from '../../railway';
import type { CarSpec, UnitType } from '../types';
import { consist } from '../consist';
import { lampMaterial, lampOn, roundedRect } from '../kit/parts';
import { EMU_SPECS, rankedUnits, unitCars, unitSaloon } from '../kit/units';
import { grabHandles, type NoseCtx, type NoseFrame, type NoseType, roundLamps, seamedDoor } from '../kit/nose';
import { ALLEGRA_GREY_FROM, DESIRO_ML, desiroBlackBand, desiroCouplerY, desiroLogo, desiroPane, makeDesiroCar } from '../kit/desiroCar';

/** How the Allegra's units rank, best first: 3 cars (as built), then 4, 2, 1. */
const ALLEGRA_UNIT_RANK: Record<number, number> = { 3: 0, 4: 1, 2: 2, 1: 3 };

/**
 * The RhB's Allegra: red all over with a thin light line along the bottom, a light grey
 * roof, dark grey skirts, light grey single-leaf doors (a window high in the middle).
 */
const ALLEGRA_L: typeof DESIRO_ML = {
  ...DESIRO_ML,
  white: 0xd71f2b, red: 0xd71f2b, orange: 0xd9dadb, black: 0x4a4e52, roof: 0xb9bcbe, lettering: 0xffffff, logo: 0xffffff,
  // The light line 0.97–1.03 m above the rails; the red down to 0.84 m, a dark skirt below it
  redTop: 2.8, orangeTop: 1.03, orangeBottom: 0.97, blackTop: 0.84,
  win: [1.65, 2.8], strip: [1.65, 2.8], winW: 1.4, pillar: 0.15, endGap: 0.7, doorGap: 0.6, stripGap: 0.6,
  door: { w: 1.0, top: 2.95, paneW: 0.45, paneX: 0, pane: [1.85, 2.7] },
  doorBorder: true,
  wheelbase: 2.2,
  screenBottom: 1.9,
  // driverWin: where the passenger windows may start, behind the driver's door
  driverWin: { x: [2.9, 3.6], y: [2.0, 2.8] },
  // Level with the RhB coaches' couplers, which it couples to
  coupler: 0.61, lamps: 1.25,
  skirt: 0.25, noseSkirt: 0.25,
  skirtBand: { h: 0.22, color: 0x4a4e52 },
  cabRaise: 0, hump: 0,
  letterCap: 0.22, letterGap: 0.06,
  singleLeaf: true,
  doorColor: 0xa9adb0,
  // The driver's door: centre back from the nose tip, width, heights, and its window's heights
  cabDoor: { centre: 1.855 /* front handle midway between the start of the nose's curve and the door's border */, w: 0.68, y: [1.06, 2.83], win: [1.65, 2.76] },
  roofBox: false,
  archedRoof: true,
};
const ALLEGRA_NOSE: NoseType = {
  body: () => consist.desiro!.white,
  cabRaise: () => consist.desiro!.cabRaise,
  profile: allegraProfile,
  semiElliptic: true,
  setIn: allegraSetIn,
  front: allegraFront,
  logo: desiroLogo,
  // On the red corners beside the windscreen's line, not under it
  lamps: (c) => roundLamps(c, 0.93, () => RAIL_TOP + consist.desiro!.lamps),
  couplerY: desiroCouplerY,
  // With no nose skirt in front of it: further forward, up to the nose's bottom edge
  plough: { top: (c) => c.bb, ahead: 0.35 },
  extras: allegraExtras,
};
export const ALLEGRA: UnitType = {
  powerSupply: 'overhead', nose: ALLEGRA_NOSE, spec: EMU_SPECS.allegra, desiro: ALLEGRA_L, glass: [0x1a2128, 0.3],
  joint: () => [RAIL_TOP + 0.25, RAIL_TOP + 3.0], // from the skirt's bottom to just under the grey roof
  build: makeDesiroCar, form: allegraForm,
  pantos: (i, m) => [i === 0 ? 'raised' : null, i === m - 1 ? 'folded' : null],
  pantoWidth: 1.45, // (the Swiss standard)
  doors: (c) => { const [pa, pb] = unitSaloon(c); return [(pa + pb) / 2]; },
};

/** Up to 4 cars, units by ALLEGRA_UNIT_RANK; above that one unit (4 cars from 6), leaving the rest to the coaches. */
function allegraForm(n: number, L: number): CarSpec[] {
  return unitCars(n <= 4 ? rankedUnits(n, ALLEGRA_UNIT_RANK) : [n >= 6 ? 4 : 3], L);
}


/** The Allegra's profile: leaning back a little from the foot, then curving back more and more into the roof above the door. */
function allegraProfile(f: NoseFrame): THREE.Curve<THREE.Vector2> {
  const { xF, xR, bb, eavesN, dir, D } = f;
  return new THREE.CubicBezierCurve(
    new THREE.Vector2(xF, bb),
    new THREE.Vector2(xF - dir * 0.15 * D.nose, bb + 0.55 * (eavesN - bb)),
    new THREE.Vector2(xF - dir * 0.88 * D.nose, eavesN - 0.01),
    new THREE.Vector2(xR, eavesN),
  );
}
/**
 * The windscreen frame set into the nose: its border's bottom (yB) is level; its sides are
 * the nose cut by two sloping planes, through points A on the nose at yB (half the width
 * apart) and the line where the roof turns grey (yg). f(y): the planes' half-width at y.
 */
function allegraWindscreenFrame(c: NoseCtx) {
  const { W, D, surf, tAtY } = c;
    const L = consist.desiro!;
    const yB = RAIL_TOP + L.win[0] - 0.05;
    const yT = RAIL_TOP + L.win[1] + 0.05;
    const yg = RAIL_TOP + ALLEGRA_GREY_FROM;
    const zA = 0.25 * W;
    const zg = (W / 2) * Math.sqrt(Math.max(0, 1 - ((yg - D.eaves) / D.roofRise) ** 2));
    const f = (y: number) => zA + ((zg - zA) * (y - yB)) / (yg - yB);
    const uAt = (y: number) => Math.min(0.999, f(y) / (W / 2));
    const onN = (u: number, y: number) => surf(tAtY(u, y), u);
    const X0 = (y: number) => onN(uAt(y), y).x;
    // Above the grey line the edge has left the nose, so X carries on as a parabola
    // fitted through three points just below it
    const [q1, q2, q3] = [yg - 0.25, yg - 0.15, yg - 0.05].map((yy) => X0(yy));
    const s2 = (q3 - 2 * q2 + q1) / 0.01;
    const s1 = (q3 - q1) / 0.2 + s2 * 0.1; // the slope at yg − 0.05
    const X = (y: number) => (y <= yg - 0.05 ? X0(y) : q3 + s1 * (y - yg + 0.05) + 0.5 * s2 * (y - yg + 0.05) ** 2);
    // G: 0.17 m along the edge curve below A; the border reaches down to G-G', where a
    // level shelf meets the nose
    let yG = yB;
    for (let arc = 0, prev = onN(uAt(yB), yB); arc < 0.17; ) {
      yG -= 0.001;
      const q = onN(uAt(yG), yG);
      arc += q.distanceTo(prev);
      prev = q;
    }
    return { yB, yT, yg, yG, f, uAt, onN, X };
}
type AllegraFrame = ReturnType<typeof allegraWindscreenFrame>;
/** Each nose's windscreen frame, for the hooks after setIn. */
const frames = new WeakMap<NoseCtx, AllegraFrame>();
/**
 * Construction points per side (u < 0, then u > 0): CD is the curve 0.34 m along the
 * nose's surface from the windscreen's side edge AB, square to it and away from the
 * middle; E and F lie on it at the border's top and bottom. The cab side window's front
 * edge runs along it.
 */
function allegraCDEF(c: NoseCtx, AWf: AllegraFrame) {
  const { surf, tAtY } = c;
    const { yB, yT, uAt, onN } = AWf;
    const walk = (u0: number, y0: number, dA: THREE.Vector3, sgn: number, dist: number) => {
      let u = u0;
      let t = tAtY(u0, y0);
      const ds = 0.002;
      const e = 1e-4;
      for (let k = 0; k < Math.round(dist / ds); k++) {
        const St = surf(Math.min(1, t + e), u).sub(surf(Math.max(0, t - e), u)).divideScalar(Math.min(1, t + e) - Math.max(0, t - e));
        const Su = surf(t, Math.min(1, u + e)).sub(surf(t, Math.max(-1, u - e))).divideScalar(Math.min(1, u + e) - Math.max(-1, u - e));
        const n = St.clone().cross(Su).normalize();
        const v = n.clone().cross(dA).normalize();
        if (v.z * sgn < 0) v.negate();
        // The step in (t, u): least squares of St dt + Su du = v ds
        const a11 = St.dot(St), a12 = St.dot(Su), a22 = Su.dot(Su);
        const b1 = St.dot(v) * ds, b2 = Su.dot(v) * ds;
        const det = a11 * a22 - a12 * a12;
        t = THREE.MathUtils.clamp(t + (a22 * b1 - a12 * b2) / det, 0, 1);
        u = THREE.MathUtils.clamp(u + (a11 * b2 - a12 * b1) / det, -1, 1);
      }
      return surf(t, u);
    };
    return [-1, 1].map((sgn) => {
      const A = onN(sgn * uAt(yB), yB);
      const B = onN(sgn * uAt(yT), yT);
      const Q = (yy: number) => onN(sgn * uAt(yy), yy);
      const off = (yy: number) => walk(sgn * uAt(yy), yy, Q(yy + 0.01).sub(Q(yy - 0.01)).normalize(), sgn, 0.34);
      const C = off(yB);
      const D = off(yT);
      const curve: THREE.Vector3[] = [];
      for (let i = 0; i <= 48; i++) curve.push(off(yB - 0.4 + ((yT - yB + 0.8) * i) / 48));
      const at = (yy: number) => {
        for (let k = 1; k < curve.length; k++) {
          const a = curve[k - 1];
          const b = curve[k];
          if ((a.y - yy) * (b.y - yy) <= 0 && a.y !== b.y) return a.clone().lerp(b, (yy - a.y) / (b.y - a.y));
        }
        return (yy < curve[0].y ? curve[0] : curve[curve.length - 1]).clone();
      };
      return { sgn, A, B, C, D, E: at(yT), F: at(yB), at };
    });
}
/** The nose's own surface between heights y0 and y1, from u = lo(y) to hi(y). */
function noseBand(c: NoseCtx, y0: number, y1: number, lo: (y: number) => number, hi: (y: number) => number, m: THREE.Material, AWf: AllegraFrame) {
  return c.gridMesh(24, 24, (a, b) => {
    const y = y0 + (y1 - y0) * a;
    const u = lo(y) + (hi(y) - lo(y)) * b;
    return AWf.onN(u, y);
  }, m);
}
/** The nose round its set-in windscreen: below G-G' and beside it. roofCut(z): how far the roof is cut back at z for the border running up into it. */
function allegraSetIn(c: NoseCtx): { roofCut: (z: number) => number } {
  const { body, tAtY, patch, surf, W, dir, xR } = c;
  const AWf = allegraWindscreenFrame(c);
  frames.set(c, AWf);
  const { yG, yg, uAt, f, X } = AWf;
  patch(() => 0, (u) => tAtY(u, yG), -1, 1, 0, body);
  noseBand(c, yG, yg, uAt, () => 1, body, AWf);
  noseBand(c, yG, yg, () => -1, (y) => -uAt(y), body, AWf);
  return {
    roofCut: (z) => {
      const yt = surf(1, THREE.MathUtils.clamp(z / (W / 2), -0.999, 0.999)).y;
      return Math.abs(z) > f(yg) ? 0 : Math.max(0, dir * (xR - X(yt)));
    },
  };
}
function allegraFront(c: NoseCtx): void {
  const { g, W, dir, o, body, glass, surf, tAtY, patch, gridMesh } = c;
  const AW = frames.get(c)!;
  const L = consist.desiro!;
  desiroBlackBand(c);
  {
    const { yB, yT, yg, yG, f, uAt, onN, X } = AW;
    const L = consist.desiro!;
    const black = mat(L.black, { roughness: 0.4 });
    // The border: straight across at every height between the sloping planes, from yB
    // (outside A, from the plane) up to the roof's arch, the nose in front of it cut away
    const zgA = f(yg);
    const archTop = (z: number) => surf(1, THREE.MathUtils.clamp(z / (W / 2), -0.999, 0.999)).y;
    const lowAt = (z: number) => Math.max(yB, yB + ((Math.abs(z) - f(yB)) * (yg - yB)) / (zgA - f(yB)));
    // Black up to the grey line, yg; above it the roof's light grey
    gridMesh(40, 48, (a, b) => {
      const z = (2 * b - 1) * zgA * 0.999;
      const y = lowAt(z) + (Math.min(yg, archTop(z)) - lowAt(z)) * a;
      return new THREE.Vector3(X(y), y, z);
    }, black);
    gridMesh(24, 48, (a, b) => {
      const z = (2 * b - 1) * zgA * 0.999;
      const y0 = Math.min(yg, archTop(z));
      const y = y0 + (archTop(z) - y0) * a;
      return new THREE.Vector3(X(y), y, z);
    }, mat(L.roof, { roughness: 0.55 }));
    // The glass inside it
    gridMesh(20, 8, (a, b) => {
      const y = yB + 0.05 + (yT - yB - 0.1) * a;
      return new THREE.Vector3(X(y) + dir * 0.006, y, (2 * b - 1) * (f(y) - 0.05));
    }, glass);
    // Below the border, down to G-G': body, straight across at every height
    gridMesh(12, 24, (a, b) => {
      const y = yG + (yB - yG) * a;
      return new THREE.Vector3(X(y), y, (2 * b - 1) * f(y));
    }, body);
    // The level shelf at G-G', between the straight edge and the nose's curve
    for (const [y, m0] of [[yG, body]] as const) {
      const ua = uAt(y);
      gridMesh(1, 24, (a, b) => {
        const u = -ua + 2 * ua * b;
        const n = onN(u, y);
        return a ? n : new THREE.Vector3(X(y), y, n.z);
      }, m0);
    }
  }
  // A headlight high in the middle, on the border above the windscreen
  {
    const w1 = RAIL_TOP + L.win[1];
    const ly = (w1 + RAIL_TOP + ALLEGRA_GREY_FROM) / 2 + 0.02;
    const slope = (AW.X(ly + 0.01) - AW.X(ly - 0.01)) / 0.02;
    const n = new THREE.Vector3(1, -slope, 0).normalize().multiplyScalar(dir);
    if (n.x * dir < 0) n.negate();
    lampOn(g, new THREE.Vector3(AW.X(ly), ly, 0).addScaledVector(n, -0.007), n, 0.1, // its back just into the flat face: lampOn's lift for curved noses would leave it floating
       lampMaterial('white', o.frontOfTrain));
  }
  // The thin light line along the bottom of the sides, carried round the front
  patch((u) => tAtY(u, RAIL_TOP + L.orangeBottom), (u) => tAtY(u, RAIL_TOP + L.orangeTop), -1, 1, 0.012, mat(L.orange, { roughness: 0.5 }));
}
function allegraExtras(c: NoseCtx): void {
  const { g, W, xF, dir, surf, normal, tAtY, gridMesh } = c;
  const L = consist.desiro!;
  const pane = desiroPane();
  const AW = frames.get(c)!;
  const CD = L.cabDoor!;
  // Cab side window: as tall as the passenger windows and level with them
  const top = RAIL_TOP + L.win[1];
  const bot = RAIL_TOP + L.win[0];
  const border = mat(0x2b2e31, { roughness: 0.5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const paneD = mat(0x15171a, { roughness: 0.25, metalness: 0.3, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
  // On the curved side of the nose, from the pillar beside the windscreen back to the flat side
  {
    // Its border's front edge runs along EF; the glass is 5 cm inside the border all round
    const NU = 64;
    const sideBand = (P: ReturnType<typeof allegraCDEF>[number], y0: number, y1: number, inset: number, out: number, m: THREE.Material) => {
      const sg = P.sgn;
      const rows = 24;
      // Per height: the arc length along the nose's level section from the flank (|u| = 1)
      // to each sampled |u|, and the front edge's arc position on it
      const rowAt = (yy: number) => {
        const us: number[] = [];
        const arc: number[] = [0];
        let prev = surf(tAtY(sg, yy), sg);
        us.push(1);
        let best = Infinity;
        let kb = 0;
        const target = P.at(yy);
        const dist = (uu: number) => surf(tAtY(sg * uu, yy), sg * uu).distanceToSquared(target);
        // Sampled evenly in angle, u = cos θ: near the flank the plan's quarter-ellipse
        // turns fast, and even steps in u would stretch the first one over many cm
        for (let k = 1; k <= NU; k++) {
          const uu = Math.cos(((k / NU) * Math.PI) / 2);
          const q = surf(tAtY(sg * uu, yy), sg * uu);
          arc.push(arc[k - 1] + q.distanceTo(prev));
          us.push(uu);
          prev = q;
          const d = q.distanceToSquared(target);
          if (d < best) {
            best = d;
            kb = k;
          }
        }
        // The nearest sample refined to the exact nearest point, so the edge is smooth
        let lo = us[Math.min(NU, kb + 1)];
        let hi = us[Math.max(0, kb - 1)];
        for (let it = 0; it < 40; it++) {
          const m1 = lo + (hi - lo) / 3;
          const m2 = hi - (hi - lo) / 3;
          if (dist(m1) < dist(m2)) hi = m2;
          else lo = m1;
        }
        const uf = (lo + hi) / 2;
        const kf = (Math.acos(THREE.MathUtils.clamp(uf, 0, 1)) / (Math.PI / 2)) * NU;
        const k0 = Math.min(NU - 1, Math.floor(kf));
        const frontArc = arc[k0] + (arc[k0 + 1] - arc[k0]) * (kf - k0);
        return { us, arc, frontArc };
      };
      const R = Array.from({ length: rows + 1 }, (_, i) => rowAt(y0 + ((y1 - y0) * i) / rows));
      const uFromArc = (r: (typeof R)[number], a: number) => {
        if (a <= 0) return 1;
        for (let k = 1; k < r.arc.length; k++)
          if (r.arc[k] >= a) return Math.cos((((k - 1 + (a - r.arc[k - 1]) / (r.arc[k] - r.arc[k - 1])) / NU) * Math.PI) / 2);
        return r.us[r.us.length - 1];
      };
      // The inset measured square to the front edge, so wider level where it leans
      const lean = (i: number) => {
        const i0 = Math.max(0, i - 1);
        const i1 = Math.min(rows, i + 1);
        return (R[i1].frontArc - R[i0].frontArc) / (((y1 - y0) * (i1 - i0)) / rows);
      };
      gridMesh(rows, 16, (a, b) => {
        const i = Math.round(a * rows);
        const yy = y0 + (y1 - y0) * a;
        const fa = Math.max(0, R[i].frontArc - inset * Math.sqrt(1 + lean(i) ** 2));
        // The back edge: the border's outside where the nose's curve starts (|u| = 1)
        const back = Math.min(inset, fa);
        const uu = sg * uFromArc(R[i], back + (fa - back) * (1 - b));
        const t = tAtY(uu, yy);
        return surf(t, uu).addScaledVector(normal(t, uu), out);
      }, m);
    };
    for (const P of allegraCDEF(c, AW)) {
      sideBand(P, bot - 0.05, top + 0.05, 0, 0.01, border);
      sideBand(P, bot, top, 0.05, 0.014, paneD);
    }
  }
  const dx = xF - dir * CD.centre;
  const y0 = RAIL_TOP + CD.y[0];
  const y1 = RAIL_TOP + CD.y[1];
  seamedDoor(c, dx, CD.w, y0, y1, mat(0x3a0a0e, { roughness: 0.8 }));
  const handle = mat(0xd9dcdf, { metalness: 0.6, roughness: 0.35 });
  const [dw0, dw1] = CD.win.map((h) => RAIL_TOP + h);
  const add = flatOn(g, W / 2);
  for (const side of [-1, 1]) add(new THREE.ShapeGeometry(roundedRect(CD.w - 0.2, dw1 - dw0, 0.06) as THREE.Shape, 6), pane, dx, (dw0 + dw1) / 2, side, 0.02);
  grabHandles(c, dx, CD.w, y0 + 1.0, 1.1, handle);
}
