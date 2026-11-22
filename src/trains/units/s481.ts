import * as THREE from 'three';
import { letterFont } from '../../wallLetters';
import { box, flatOn, indexedGeo, mat, mesh, meshFrom } from '../../util';
import { RAIL_TOP } from '../../railway';
import { stock } from '../../stock';
import type { Car, CarEnds, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { BAND_GLASS } from '../liveries';
import { curveRoofEnd, lampMaterial, lampOn, roundedRect } from '../kit/parts';
import { addFittedLetters } from '../kit/lettering';
import { EMU_SPECS, rankedUnits, unitBody, unitRun, unitRunningGear, windowLayout } from '../kit/units';
import { buildNose, type NoseCtx, noseDbLogo, type NoseFrame, noseRound, type NoseType, roundedNosePanel } from '../kit/nose';

/**
 * The Berlin S-Bahn 481 (heights above the rails): ochre above, dark red below, a thin black
 * line between them, a black band along the bottom; at the front a big windscreen with a lamp
 * in each of its lower corners.
 */
const S81 = {
  ochre: 0xe2bd58, red: 0xb3222e, black: 0x1d1e20, roof: 0xe2bd58, under: 0x34373b, glass: 0x1f262d,
  /** The black band's top, the red's top (the black line above it), the line's top. */
  blackTop: 1.0 /* the floor */, redTop: 1.88, lineTop: 1.93,
  /** The windows (bottom, top), the width they're kept nearest, the pillar between a pair, the gap to a door, their corners' radius. */
  win: [2.02, 2.98], winTarget: 1.3, pillar: 0.28, doorGap: 0.32, winR: 0.1,
  /** Doors: width (two leaves), bottom (the floor), top; each leaf's window width. */
  door: { w: 1.3, bottom: 1.0, top: 3.08, paneW: 0.36 },
  /** The cab's narrow door behind the front: its front edge behind the corner's rounding, its width. */
  cabDoor: { front: 0.15, w: 0.62 },
  /** The front: the red's top there; the windscreen (bottom, top, half-width); the coupler's recess (half-width, top); the lamps' radius; the shunting end's window (half-width, bottom, top). */
  frontRedTop: 1.88, screen: [1.98, 3.1, 0.86], couplerBox: [0.36, 1.4], lampR: 0.1, shuntWin: [0.32, 2.1, 2.9],
};
const flatRoofProfile = (u: number) => {
  const hw = consist.dim.width / 2;
  const r = consist.dim.roofRise;
  const u0 = 1 - r / hw;
  const a = Math.abs(u);
  if (a <= u0) return 1;
  const t = Math.min(1, (a - u0) / (1 - u0));
  return Math.sqrt(Math.max(0, 1 - t * t));
};
const S481_NOSE: NoseType = {
  body: () => S81.red,
  profile: s481Profile,
  roof: flatRoofProfile,
  flankStripes: s481FlankStripes,
  front: s481Front,
  logo: s481Logo,
  lamps: s481Lamps,
  couplerY: () => RAIL_TOP + 0.95,
};

/** A 481 car's side: an end window, a door, a pair of windows between each two doors, an end window. */
function s481Layout(c: CarEnds): { doors: number[]; windows: { x: number; w: number }[] } {
  const o = { margin: [0.15, 0.35] as [number, number], doorW: S81.door.w, gap: S81.doorGap, pillar: S81.pillar, endRatio: () => 1, target: S81.winTarget };
  // A middle car gets as many doors as an end car of its length.
  const doors = !c.cabFront && !c.cabRear ? windowLayout({ len: c.len, cabFront: true, cabRear: false }, o).doors.length : undefined;
  return windowLayout(c, { ...o, doors });
}

/** A Berlin S-Bahn 481 car; doors outlined by their seams, and at a cab or shunting end a narrow cab door behind the front. */
function make481Car(c: UnitCar, index: number): Car {
  const D = consist.dim;
  const g = new THREE.Group();
  const W = D.width;
  const onSide = flatOn(g, W / 2);
  const bb = D.bodyBottom;
  const y = (h: number) => RAIL_TOP + h;
  const dark = mat(S81.under, { roughness: 0.8 });
  const glass = mat(BAND_GLASS, { roughness: 0.15, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const seamMat = mat(0x2a2c2e, { roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const [xa, xb] = unitBody(c);
  const sa = c.cabRear ? xa + noseRound() - 0.01 : xa;
  const sb = c.cabFront ? xb - noseRound() + 0.01 : xb;
  const sideL = sb - sa;
  const sideMid = (sa + sb) / 2;
  const band = (y0: number, y1: number, color: number) => g.add(box(sideL + 0.01, y1 - y0, W + 0.012, mat(color, { roughness: 0.45 }), sideMid, (y0 + y1) / 2, 0));
  // At a coupled end the roof rounds down into the end wall with radius RR, so the body's
  // top band stops RR short of the end there.
  const RR = D.roofRise;
  const ochreM = mat(S81.ochre, { roughness: 0.45 });
  g.add(box(sideL, D.eaves - RR - bb, W, ochreM, sideMid, (bb + D.eaves - RR) / 2, 0));
  {
    const ua = c.cabRear ? sa : sa + RR;
    const ub = c.cabFront ? sb : sb - RR;
    g.add(box(ub - ua, RR, W, ochreM, (ua + ub) / 2, D.eaves - RR / 2, 0));
  }
  band(bb, y(S81.blackTop), S81.black);
  band(y(S81.blackTop), y(S81.redTop), S81.red);
  band(y(S81.redTop), y(S81.lineTop), S81.black);
  // Sampled finely round the roof's rounded edges so they read as curves, not chamfers.
  const us: number[] = [];
  {
    const u0 = 1 - D.roofRise / (W / 2);
    const C = 12;
    for (let i = 0; i <= C; i++) us.push(-1 + (1 - u0) * (1 - Math.cos((i / C) * (Math.PI / 2))));
    for (let i = 1; i < 8; i++) us.push(-u0 + (2 * u0 * i) / 8);
    for (let i = C; i >= 0; i--) us.push(1 - (1 - u0) * (1 - Math.cos((i / C) * (Math.PI / 2))));
  }
  const ra = c.cabRear ? xa : xa + RR;
  const rb = c.cabFront ? xb : xb - RR;
  const roofL = rb - ra;
  const roofMid = (ra + rb) / 2;
  const roof = (() => {
    const bodyL = roofL;
    const N = us.length - 1;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= N; i++) {
      const u = us[i];
      const yy = D.roofRise * flatRoofProfile(u);
      pos.push(-bodyL / 2, yy, (u * W) / 2, bodyL / 2, yy, (u * W) / 2);
      if (i) idx.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1);
    }
    return indexedGeo(pos, idx);
  })();
  if (c.cabFront) curveRoofEnd(roof, roofL / 2, -1, W / 2, noseRound());
  if (c.cabRear) curveRoofEnd(roof, -roofL / 2, 1, W / 2, noseRound());
  g.add(mesh(roof, mat(S81.roof, { roughness: 0.55 }), roofMid, D.eaves, 0));
  // The rounding at a coupled end: the roof's section swept round a quarter circle of
  // radius RR into the end wall.
  for (const [cab, e, x0] of [[c.cabFront, 1, rb], [c.cabRear, -1, ra]] as const) {
    if (cab) continue;
    const hw = W / 2;
    const M = 10;
    const yLo = D.eaves - RR;
    const pos: number[] = [];
    const idx: number[] = [];
    const rowAt = (th: number) => {
      const d = RR * (1 - Math.cos(th));
      const x = x0 + e * RR * Math.sin(th);
      const pts: [number, number, number][] = [[x, yLo, -hw]];
      for (const u of us) pts.push([x, Math.max(yLo, D.eaves + D.roofRise * flatRoofProfile(u) - d), (u * W) / 2]);
      pts.push([x, yLo, hw]);
      return pts;
    };
    let cols = 0;
    for (let k = 0; k <= M; k++) {
      const row = rowAt((k / M) * (Math.PI / 2));
      cols = row.length;
      for (const p of row) pos.push(...p);
      if (k) for (let j = 1; j < cols; j++) {
        const a = (k - 1) * cols + j - 1;
        idx.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
      }
    }
    g.add(meshFrom(pos, idx, new THREE.MeshStandardMaterial({ color: S81.roof, roughness: 0.55, side: THREE.DoubleSide }), true));
    // The end wall's top, up to where the rounding meets it.
    const last = rowAt(Math.PI / 2);
    const face = new THREE.Shape(last.map(([, py, pz]) => new THREE.Vector2(pz, py)));
    const fg = new THREE.ShapeGeometry(face).rotateY(Math.PI / 2);
    g.add(mesh(fg, new THREE.MeshStandardMaterial({ color: S81.ochre, roughness: 0.45, side: THREE.DoubleSide }), x0 + e * RR, 0, 0));
  }
  // Equipment boxes under the floor, between the bogies.
  {
    const inF = c.cabFront ? consist.endBogie + 1.6 : 1.6;
    const inR = c.cabRear ? consist.endBogie + 1.6 : 1.6;
    const x0 = -c.len / 2 + inR;
    const x1 = c.len / 2 - inF;
    const pattern = [[1.6, 0.45], [0.9, 0.35], [2.2, 0.5], [1.2, 0.4], [1.8, 0.45]];
    let x = x0;
    for (let i = 0; x < x1 - 0.5; i++) {
      const [l0, h] = pattern[i % pattern.length];
      const l = Math.min(l0, x1 - x);
      g.add(box(l, h, W - 0.6, dark, x + l / 2, bb - h / 2, 0));
      x += l + 0.35;
    }
  }
  const DR = S81.door;
  const seams = (x0: number, x1: number, side: number) => {
    const z = side * (W / 2 + 0.01);
    const [d0, d1] = [y(DR.bottom), y(DR.top)];
    for (const x of [x0, x1]) g.add(box(0.025, d1 - d0, 0.008, seamMat, x, (d0 + d1) / 2, z));
    for (const yy of [d0, d1]) g.add(box(x1 - x0 + 0.025, 0.025, 0.008, seamMat, (x0 + x1) / 2, yy, z));
  };
  const pane = (x: number, w: number, side: number) => {
    onSide(new THREE.ShapeGeometry(roundedRect(w, S81.win[1] - S81.win[0], S81.winR) as THREE.Shape, 6), glass, x, y((S81.win[0] + S81.win[1]) / 2), side, 0.014);
  };
  const layout = s481Layout(c);
  for (const side of [-1, 1]) {
    for (const x of layout.doors) {
      seams(x - DR.w / 2, x + DR.w / 2, side);
      g.add(box(0.025, y(DR.top) - y(DR.bottom), 0.016, seamMat, x, (y(DR.bottom) + y(DR.top)) / 2, side * (W / 2 + 0.014)));
      for (const e of [-1, 1]) pane(x + (e * DR.w) / 4, DR.paneW, side);
    }
    for (const win of layout.windows) pane(win.x, win.w, side);
    for (const [cab, e] of [[c.cabFront, 1], [c.cabRear, -1]] as const) {
      if (!cab) continue;
      const front = e * (c.len / 2 - D.nose - noseRound() - S81.cabDoor.front);
      const back = front - e * S81.cabDoor.w;
      seams(Math.min(front, back), Math.max(front, back), side);
      pane((front + back) / 2, S81.cabDoor.w - 0.22, side);
    }
  }
  // Lettering on the red between two doors: behind the first doors on a leading car, the
  // same from the rear on a trailing car, the middle gap (rear of two) on a middle car.
  {
    const ds = [...layout.doors].sort((a, b) => a - b); // rear to front
    const gaps = ds.slice(1).map((x, i) => [ds[i] + DR.w / 2 + 0.2, x - DR.w / 2 - 0.2]);
    let gap: number[] | undefined;
    if (gaps.length) {
      if (c.cabFront) gap = gaps[gaps.length - 1];
      else if (c.cabRear) gap = gaps[0];
      else gap = gaps[Math.floor((gaps.length - 1) / 2)];
    }
    if (gap && stock.lettering) {
      const [a, b] = gap;
      addFittedLetters(g, letterFont(), stock.lettering, a, b, { cap: 0.2, minCap: 0.1, tracking: 0.1, mid: (y(S81.blackTop) + y(S81.redTop)) / 2, z: W / 2 + 0.012, m: mat(0xffffff, { roughness: 0.5 }) });
    }
  }
  if (c.cabFront) buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false, bogieIn: consist.endBogie, flat: c.flatFront });
  if (c.cabRear) buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index), bogieIn: consist.endBogie, flat: c.flatRear });
  return unitRunningGear(g, c, dark);
}


function s481Profile(f: NoseFrame): THREE.Curve<THREE.Vector2> {
  const { xF, xR, bb, eavesN, dir } = f;
  // Nearly upright, leaning back a little, its top rounded over into the roof.
  return new THREE.CubicBezierCurve(new THREE.Vector2(xF, bb), new THREE.Vector2(xF - dir * 0.04, bb + 0.7 * (eavesN - bb)), new THREE.Vector2(xF - dir * 0.15, eavesN), new THREE.Vector2(xR, eavesN));
}
function s481FlankStripes(c: NoseCtx): void {
  const { bb, eavesN, flankStripe } = c;
  flankStripe(RAIL_TOP + S81.lineTop, eavesN, S81.ochre); // starts above the black line: overlapping it z-fights
  flankStripe(RAIL_TOP + S81.redTop, RAIL_TOP + S81.lineTop, S81.black);
  flankStripe(bb, RAIL_TOP + S81.blackTop, S81.black);
}
function s481Front(c: NoseCtx): void {
  const { g, W, bb, dir, o, glass, surf, tAtY, patch } = c;
  const roundedPanel = (u0: number, u1: number, y0: number, y1: number, r: number, out: number, m: THREE.Material) => roundedNosePanel(c, u0, u1, y0, y1, r, out, m);
    // Red up to below the windscreen, ochre above; a windscreen (a small window at a
    // shunting end); a black recess for the coupler.
    const yy = (h: number) => RAIL_TOP + h;
    const F = S81;
    // No black band across the front itself: the red runs down to the skirt.
    patch((u) => tAtY(u, yy(F.frontRedTop)), () => 1, -1, 1, 0.006, mat(F.ochre, { roughness: 0.45 }));
    if (o.flat) {
      const [wu, w0, w1] = F.shuntWin;
      patch((u) => tAtY(u, yy(w0)), (u) => tAtY(u, yy(w1)), -wu, wu, 0.012, glass);
    } else {
      // The windscreen in a black border whose corners are rounded to the lamps' radius.
      const [s0, s1, su] = F.screen;
      // The border's top sits as far below the top of the front (along the surface, in the
      // middle) as its sides are from the front's sides (across, at mid-height).
      const midY = (yy(s0) + yy(s1)) / 2;
      const arcU = (ua: number, ub: number, h: number) => {
        let len = 0;
        let prev = surf(tAtY(ua, h), ua);
        for (let i = 1; i <= 40; i++) {
          const u = ua + ((ub - ua) * i) / 40;
          const q = surf(tAtY(u, h), u);
          len += q.distanceTo(prev);
          prev = q;
        }
        return len;
      };
      const sideGap = arcU(su + 0.03, 1, midY);
      let borderTop = yy(s1) + 0.04;
      {
        // Walk down the middle from the top of the front until that far along it.
        let len = 0;
        let prev = surf(1, 0);
        for (let i = 1; i <= 400; i++) {
          const t = 1 - i / 400;
          const q = surf(t, 0);
          len += q.distanceTo(prev);
          prev = q;
          if (len >= sideGap) {
            borderTop = Math.max(borderTop, q.y);
            break;
          }
        }
      }
      roundedPanel(-su - 0.03, su + 0.03, yy(s0) - 0.04, borderTop, S81.lampR, 0.009, mat(F.black, { roughness: 0.4 }));
      // The glass stops at the lamps' tops; the lamps stand in the border's lower corners.
      const glassBottom = yy(s0) - 0.04 + (S81.lampR + 0.008) + S81.lampR;
      roundedPanel(-su, su, glassBottom, yy(s1), 0.001, 0.013, glass); // square-cornered
    }
    patch(() => 0, (u) => tAtY(u, yy(F.couplerBox[1])), -F.couplerBox[0], F.couplerBox[0], 0.009, mat(0x141517, { roughness: 0.7 }));
    // A grey skirt under the front, hanging from the nose's bottom edge to 0.3 m over the
    // rails; the coupler's black recess carries on halfway down it.
    {
      const N = 32;
      const top = bb + 0.01;
      const bot = RAIL_TOP + 0.3;
      const lean = 0;
      const pos: number[] = [];
      const idx: number[] = [];
      const recess: number[] = [];
      const ridx: number[] = [];
      // Sides cut at 45°: the bottom edge narrower than the top by its height each side.
      const uBot = 0.92 - (top - bot) / (W / 2);
      for (let i = 0; i <= N; i++) {
        const u = -0.92 + (1.84 * i) / N;
        const p = surf(0, u);
        const ub = THREE.MathUtils.clamp(u, -uBot, uBot);
        const pb = surf(0, ub);
        pos.push(p.x, top, p.z, pb.x - dir * lean, bot, pb.z);
        if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
      }
      for (let i = 0; i <= 8; i++) {
        const u = -F.couplerBox[0] + (2 * F.couplerBox[0] * i) / 8;
        const p = surf(0, u);
        recess.push(p.x + dir * 0.004, top, p.z, p.x - dir * (lean - 0.004), (top + bot) / 2, p.z);
        if (i) ridx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
      }
      for (const [ps, ix, color] of [[pos, idx, 0x6c7074], [recess, ridx, 0x141517]] as const) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3));
        geo.setIndex(ix);
        geo.computeVertexNormals();
        const m = mesh(geo, mat(color, { roughness: 0.6, side: THREE.DoubleSide }));
        m.castShadow = false;
        g.add(m);
      }
      // Buffers: a wide, low solid black block either side, standing out from the front.
      const blockMat = mat(0x141517, { roughness: 0.6 });
      for (const e of [-1, 1]) {
        const z = e * 1.05;
        // Centred on the top of the sides' black band.
        const by = RAIL_TOP + S81.blackTop;
        const p = surf(tAtY(z / (W / 2), by), z / (W / 2));
        g.add(box(0.2, 0.22, 0.48, blockMat, p.x + dir * 0.05, by, z));
      }
    }
}
function s481Logo(c: NoseCtx): void {
  // On the red above the coupler's recess; none at a shunting end.
  if (!c.o.flat) noseDbLogo(c, RAIL_TOP + (S81.couplerBox[1] + S81.frontRedTop) / 2, 0.02, 0.32, 1.3);
}
function s481Lamps(c: NoseCtx): void {
  const { g, o, surf, normal, tAtY } = c;
  for (const e of [-1, 1]) {
    const k = o.flat ? 0.7 : 1;
    // A round lamp in the windscreen border's lower corner (or the shunting window's), its
    // centre one lamp-radius in from the border's side and bottom, measured along the surface.
    const [s0, , su] = S81.screen;
    // A hair further in than its radius: the flat lamp stands proud of the curving front.
    const rB = (o.flat ? 0.07 : S81.lampR) + 0.008;
    const edgeU = o.flat ? S81.shuntWin[0] : su + 0.03;
    const ly = RAIL_TOP + (o.flat ? S81.shuntWin[1] : s0 - 0.04) + rB;
    let lu0 = edgeU;
    for (let i = 0; i < 40; i++) {
      const a0 = surf(tAtY(lu0, ly), lu0);
      const a1 = surf(tAtY(edgeU, ly), edgeU);
      if (a0.distanceTo(a1) >= rB) break;
      lu0 -= 0.005;
    }
    const lu = e * lu0;
    const lt = tAtY(lu, ly);
    const ln = normal(lt, lu);
    lampOn(g, surf(lt, lu).addScaledVector(ln, -0.012), ln, o.flat ? 0.07 : S81.lampR, mat(0x111214, { roughness: 0.4 }));
    lampOn(g, surf(lt, lu), ln, 0.075 * k, o.rearOfTrain ? lampMaterial('red', true) : lampMaterial('white', o.frontOfTrain));
  }
}

export const S481: UnitType = {
  powerSupply: 'thirdRail', nose: S481_NOSE, spec: EMU_SPECS.s481, shuntingEnds: true, build: make481Car, doors: (c) => s481Layout(c).doors,
  form: unitRun((n) => rankedUnits(n, { 2: 0, 3: 1, 1: 2 })), // an odd count puts a three-car unit in front, not a lone car at the back
  cabBody: () => noseRound() + S81.cabDoor.front + S81.cabDoor.w + 0.15,
};
