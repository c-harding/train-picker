import * as THREE from 'three';
import { box, cylX, mat, mesh, meshFrom } from '../../util';
import { RAIL_TOP } from '../../railway';
import type { Car, LocoType } from '../types';
import { consist } from '../consist';
import { addHangingCoupling, addSnowplough, archRound, COUPLING_Y, curveRoofEnd, ELECTRIC_BUFFER_SHORTEN, HOOK_REACH, lampMaterial, lampOn, SKIRT } from '../kit/parts';
import { addEmblemAt, addLocoEmblem } from '../kit/lettering';
import { addRoundBuffers, ROUND_HEAD, type SideBuffer } from '../kit/buffers';
import { addWheels, WHEEL_RADIUS } from '../kit/wheels';
import { addPantograph, PANTOGRAPH_GREY } from '../kit/pantograph';
import { CAB_NOSE_LEN, noseCurve } from '../kit/cabNose';
import { DB_LOCO, RJ_STRIPE_H, RJ_STRIPE_Y } from '../liveries';

/**
 * Siemens ES64U2 "Taurus" (DB class 182), real dimensions: 19.58 m over buffers,
 * 3.0 m wide, two two-axle bogies with 1.15 m wheels, bogie centres 9.9 m apart
 * and a 2.9 m bogie wheelbase.
 */
const TAURUS = {
  half: 19.58 / 2 - 0.41, // running length; the buffers add the rest, like the other locos
  width: 3.0,
  bogieX: 4.95,
  bogieWheelbase: 2.9,
  solebarBottom: RAIL_TOP + 0.95, // dark grey band along the bottom of the body
  bodyBottom: RAIL_TOP + 1.55, // the red starts here
  // Roof the same shape as the coaches': eaves at the same height, the same rise
  roofEdge: 4.018, // = CARRIAGE_EAVES
  roofRise: 0.574, // = the coaches' roof rise
  noseLen: CAB_NOSE_LEN,
  cabRoofLen: 1.6, // the roof section over each cab
};
/**
 * Length of the cab side windows from the nose's corner when no driving trailer sets it:
 * the Railjet's, whose trailer door leaves the window little more than the nose's curve.
 */
const RJ_CAB_WINDOW_LEN = -0.0635;


/**
 * The Taurus, simplified: a rounded nose with a wraparound windscreen and trapezoid cab
 * side windows (cabWindowLen long), a solebar band with the buffers set into it, and
 * pantographs and a roof line on insulators. Its two bogies follow the track.
 */
function makeTaurus(cabWindowLen = RJ_CAB_WINDOW_LEN): Car {
  const T = TAURUS;
  const g = new THREE.Group();
  const lv = consist.loco?.livery ?? DB_LOCO;
  const bands = lv.bands;
  const red = mat(lv.body, { roughness: 0.4 });
  const dark = mat(lv.dark, { roughness: 0.7 });
  const darker = mat(0x2a2e31, { roughness: 0.8 });
  const black = mat(0x111214, { roughness: 0.4 });
  // The windscreen's glass is dark; the side windows' is the livery's, if it has one
  const glass = mat(0x0f1a24, { roughness: 0.15, metalness: 0.3 });
  const sideGlass = lv.sideGlass === undefined ? glass : mat(lv.sideGlass, { roughness: 0.15, metalness: 0.2 });
  const W = T.width;
  const front = T.half - 0.05; // the cab front faces
  const noseTop = front - T.noseLen; // where the nose meets the roof line
  /** Where the windscreen glass starts on the nose curve (the side windows' bottoms line up with it). */
  const WINDSCREEN_T0 = 0.45;

  // The body starts at the bottom of the solebar band
  const base = T.solebarBottom;
  const nose = (dir: number) => noseCurve(dir * front, dir * noseTop, base, T.roofEdge);

  // The roof's arch carries on round the nose: seen from above, the nose's corners are
  // rounded by the same arch, as deep as the roof rises, all the way down
  const plan = (_t: number) => T.roofRise;
  /** The side walls' outline: the nose curve at the sides, set back by the rounding. */
  const sideCurve = (dir: number) => ({
    getPoint: (t: number) => {
      const p = nose(dir).getPoint(t);
      return new THREE.Vector2(p.x - dir * plan(t), p.y);
    },
    getTangent(t: number) {
      const e = 1e-3;
      const a = this.getPoint(Math.max(0, t - e));
      const b = this.getPoint(Math.min(1, t + e));
      return b.sub(a).normalize();
    },
  });

  // Red body: the side profile extruded across the width
  const profile = new THREE.Shape();
  const sidePts = (dir: number) => Array.from({ length: 21 }, (_, i) => sideCurve(dir).getPoint(i / 20));
  profile.moveTo(-front + plan(0), base);
  profile.lineTo(front - plan(0), base);
  for (const p of sidePts(1).slice(1)) profile.lineTo(p.x, p.y);
  profile.lineTo(-noseTop, T.roofEdge);
  for (const p of sidePts(-1).reverse().slice(1)) profile.lineTo(p.x, p.y);
  profile.closePath();
  g.add(mesh(new THREE.ExtrudeGeometry(profile, { depth: W, bevelEnabled: false }).translate(0, 0, -W / 2), red));

  // The nose's surface continues the roof's arch: across the width each profile is the
  // nose curve stretched up by the arch's height there, so at the top it meets the roof
  // exactly and towards the bottom it flattens out. u runs across, −1 to 1.
  const H0 = T.roofEdge - base;
  const surf = (dir: number, t: number, u: number) => {
    const p = nose(dir).getPoint(t);
    const hu = H0 + T.roofRise * Math.sqrt(Math.max(0, 1 - u * u));
    return new THREE.Vector3(p.x - dir * plan(t) * archRound(u), base + ((p.y - base) * hu) / H0, (u * W) / 2);
  };
  /** Outward normal of the nose surface (numerically). */
  const surfNormal = (dir: number, t: number, u: number) => {
    const e = 1e-3;
    const dt = surf(dir, Math.min(1, t + e), u).sub(surf(dir, Math.max(0, t - e), u));
    const du = surf(dir, t, Math.min(1, u + e)).sub(surf(dir, t, Math.max(-1, u - e)));
    const n = dt.cross(du).normalize();
    if (n.x * dir + n.y < 0) n.negate();
    return n;
  };
  /** Where on the nose (t) the surface reaches height y, at position u across. */
  const tAtY = (dir: number, u: number, y: number) => {
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 30; k++) {
      const mid = (lo + hi) / 2;
      if (surf(dir, mid, u).y < y) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  /** A patch of the nose surface over t0..t1 and u0..u1, lifted `out` off it; t0 and t1 may depend on u (e.g. for a level bottom edge). */
  const nosePatch = (dir: number, t0: number | ((u: number) => number), t1: number | ((u: number) => number), u0: number, u1: number, out: number, material: THREE.Material) => {
    // Across the width, sample evenly by angle round the arch (like the roof's own
    // segments), not evenly in u: the arch turns sharply near the sides, and even steps
    // in u would leave visible facets there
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
        const p = surf(dir, t, u).addScaledVector(surfNormal(dir, t, u), out);
        pos.push(p.x, p.y, p.z);
        if (i > 0 && j > 0) {
          const a = (i - 1) * (nu + 1) + (j - 1);
          const b = a + 1;
          const c = a + nu + 1;
          const d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }
    }
    const m = material as THREE.MeshStandardMaterial;
    g.add(meshFrom(pos, idx, new THREE.MeshStandardMaterial({ color: m.color, roughness: m.roughness, metalness: m.metalness, side: THREE.DoubleSide }), true));
  };
  for (const dir of [1, -1]) nosePatch(dir, 0, 1, -1, 1, 0, red);

  // Roof: shallow arches, with hatches along the middle
  const roofArch = (len: number, material: THREE.Material, x: number, noseEnd = 0) => {
    const geo = new THREE.CylinderGeometry(W / 2, W / 2, len, 24, 1, false, 0, Math.PI)
      .rotateZ(Math.PI / 2)
      .scale(1, T.roofRise / (W / 2), 1);
    // The end meeting the nose follows its rounded top edge
    if (noseEnd) curveRoofEnd(geo, (noseEnd * len) / 2, -noseEnd, W / 2, T.roofRise);
    g.add(mesh(geo, material, x, T.roofEdge, 0));
  };
  const midLen = 2 * (noseTop - T.cabRoofLen);
  // On the Railjet the roof is dark red like the sides, with a grey stripe down the
  // middle as wide as the windscreen's black band; on the Taurus it's grey all over
  const roofMat = bands ? red : dark;
  for (const dir of [1, -1]) roofArch(T.cabRoofLen, roofMat, dir * (noseTop - T.cabRoofLen / 2), dir);
  roofArch(midLen, roofMat, 0);
  /** Half-width (as a fraction across) of the windscreen's black band. */
  const uBandRoof = (W / 2 - 0.28) / (W / 2);
  if (bands) {
    const th0 = Math.acos(uBandRoof);
    const len = 2 * noseTop;
    const r = W / 2 + 0.004;
    const stripe = new THREE.CylinderGeometry(r, r, len, 24, 1, true, th0, Math.PI - 2 * th0)
      .rotateZ(Math.PI / 2)
      .scale(1, (T.roofRise + 0.004) / r, 1);
    for (const end of [1, -1]) curveRoofEnd(stripe, (end * len) / 2, -end, W / 2, T.roofRise);
    const sm = mesh(stripe, new THREE.MeshStandardMaterial({ color: bands.roofStripe, roughness: 0.7, side: THREE.DoubleSide }), 0, T.roofEdge, 0);
    sm.castShadow = false;
    g.add(sm);
  }
  for (const hx of [-3.4, -1.1, 1.1, 3.4]) g.add(box(1.9, 0.08, 1.5, darker, hx, T.roofEdge + T.roofRise - 0.02, 0));

  // Windscreens and their black band, following the nose's curve; trapezoid side windows
  const sideWindow = (dir: number, side: number, grow: number, material: THREE.Material, out: number) => {
    // A contour: the front and top edges keep a fixed distance from the side panel's
    // outline (the nose curve and the roof line), measured square to it
    const inset = 0.32 - grow;
    const curve = sideCurve(dir);
    // Bottom edge level with the bottom of the windscreen
    const yb = curve.getPoint(WINDSCREEN_T0).y - grow;
    // Same length as the driving trailer's, from the corner where the nose meets the side,
    // so the windows at both ends of the train match
    const xBack = dir * (noseTop - T.roofRise - cabWindowLen - grow);
    const r = 0.18;
    const edge: THREE.Vector2[] = [];
    for (let i = 0; i <= 60; i++) {
      const t = i / 60;
      const p = curve.getPoint(t);
      const tan = curve.getTangent(t);
      // outward normal of the outline (away from the body), then step inwards along it
      let nx = dir * Math.abs(tan.y);
      let ny = Math.abs(tan.x);
      const len = Math.hypot(nx, ny) || 1;
      nx /= len;
      ny /= len;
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
    const m = material as THREE.MeshStandardMaterial;
    g.add(mesh(new THREE.ShapeGeometry(shape, 8).translate(0, 0, side * (W / 2 + out)), new THREE.MeshStandardMaterial({ color: m.color, roughness: 0.3, side: THREE.DoubleSide })));
  };
  for (const dir of [1, -1]) {
    // Windscreen with a red border at the sides and above it
    const uBand = (W / 2 - 0.28) / (W / 2);
    const uGlass = (W / 2 - 0.42) / (W / 2);
    // Level bottom edges (curved round the nose, but horizontal); the windscreen's
    // bottom is at the same height as the side windows' bottoms
    const bandY = nose(dir).getPoint(0.4).y;
    const glassY = nose(dir).getPoint(WINDSCREEN_T0).y;
    nosePatch(dir, (u) => tAtY(dir, u, bandY), 0.86, -uBand, uBand, 0.012, black);
    // The grey roof carries on down the nose to the top of the black band (on the Railjet
    // just the middle stripe)
    if (bands) nosePatch(dir, 0.86, 1, -uBand, uBand, 0.008, dark);
    else nosePatch(dir, 0.86, 1, -1, 1, 0.008, dark);
    nosePatch(dir, (u) => tAtY(dir, u, glassY), 0.82, -uGlass, uGlass, 0.022, glass);
    for (const side of [-1, 1]) {
      sideWindow(dir, side, 0.07, black, 0.006);
      sideWindow(dir, side, 0, sideGlass, 0.012);
    }
  }

  {
    // Bands along the whole length and round the noses: on the sides out to the nose's
    // outline, and across the nose surface at the same heights
    const band = (y0: number, y1: number, material: THREE.Material) => {
      // Side: a shape bounded at both ends by the nose curve at those heights
      const edge = (dir: number, y: number) => sideCurve(dir).getPoint(tAtY(dir, 1, y)).x;
      const pts: THREE.Vector2[] = [];
      for (let k = 0; k <= 8; k++) {
        const y = y0 + ((y1 - y0) * k) / 8;
        pts.push(new THREE.Vector2(edge(1, y), y));
      }
      for (let k = 8; k >= 0; k--) {
        const y = y0 + ((y1 - y0) * k) / 8;
        pts.push(new THREE.Vector2(edge(-1, y), y));
      }
      const shape = new THREE.Shape(pts);
      for (const side of [-1, 1]) {
        const geo = new THREE.ShapeGeometry(shape).translate(0, 0, side * (W / 2 + 0.004));
        if (side < 0) geo.scale(1, 1, 1);
        const m = mesh(geo, new THREE.MeshStandardMaterial({ color: (material as THREE.MeshStandardMaterial).color, roughness: 0.5, side: THREE.DoubleSide }));
        m.castShadow = false;
        g.add(m);
      }
      // Front: across the nose surface between the same heights
      for (const dir of [1, -1]) nosePatch(dir, (u) => tAtY(dir, u, y0), (u) => tAtY(dir, u, y1), -1, 1, 0.006, material);
    };
    if (bands) {
      const greyTop = RJ_STRIPE_Y - RJ_STRIPE_H / 2;
      band(base, greyTop, mat(bands.below, { roughness: 0.5 }));
      band(greyTop, greyTop + RJ_STRIPE_H, mat(bands.stripe, { roughness: 0.45 })); // in line with the coaches' stripe
    } else {
      // Taurus: the dark grey solebar band along the bottom, carried round the nose
      band(base, T.bodyBottom, dark);
    }
  }
  // Halfway along, centred in the red area above the side stripe (the Taurus uses the same height)
  addLocoEmblem(g, 0, (RJ_STRIPE_Y + RJ_STRIPE_H / 2 + T.roofEdge) / 2, W / 2);

  // Beneath the body between the bogies: a skirt panel if the livery has one, else a narrower box
  if (lv.skirt !== undefined) {
    // Nearly the full width, down to the coaches' middle skirt panels
    const len = 2 * (T.bogieX - T.bogieWheelbase / 2 - 0.75);
    g.add(box(len, T.solebarBottom - SKIRT.bottom, W - 0.06, mat(lv.skirt, { roughness: 0.5 }), 0, (T.solebarBottom + SKIRT.bottom) / 2, 0));
  } else {
    g.add(box(2 * (T.bogieX - T.bogieWheelbase / 2 - 0.9), 0.5, W - 0.4, dark, 0, T.solebarBottom - 0.25, 0));
  }

  let rearBuffers: SideBuffer[] | undefined;
  for (const [x, dir] of [
    [T.half + 0.041, 1],
    [-T.half - 0.041, -1],
  ] as const) {
    // Buffers and the draw hook mount straight onto the foot of the curved front (no
    // separate buffer beam): their shanks run back to the body surface at that height
    const bodyAt = (z: number) => surf(dir, tAtY(dir, z / (W / 2), COUPLING_Y), z / (W / 2)).x - dir * 0.02;
    {
      // Draw hooks at both ends; at the front an unused screw coupling hangs from it
      const from = bodyAt(0);
      const tip = x + dir * (0.103 + HOOK_REACH - ELECTRIC_BUFFER_SHORTEN); // shorter, like the buffers
      g.add(box(Math.abs(tip - from), 0.123, 0.164, black, (from + tip) / 2, COUPLING_Y, 0));
      if (dir > 0) addHangingCoupling(g, tip, dir);
    }
    const ends = addRoundBuffers(g, dir, bodyAt, x + dir * (0.267 + ROUND_HEAD.t / 2 - ELECTRIC_BUFFER_SHORTEN), black);
    if (dir < 0) rearBuffers = ends;
    // Snowplough: a V, its point in line with the foot of the nose
    addSnowplough(g, dir * front, dir, T.solebarBottom - 0.05, W - 0.5, darker);
    // Lights at both ends, so it can be driven either way: white headlights low in the
    // corners and one above the windscreen, red tail lights beside the low ones. At the
    // front the white ones are lit; the rear end is coupled to the train, so all off.
    const white = lampMaterial('white', dir > 0);
    const redLamp = lampMaterial('red', false);
    for (const z of [-1.0, 1.0]) {
      const u = z / (W / 2);
      lampOn(g, surf(dir, 0.12, u), surfNormal(dir, 0.12, u), 0.09, white);
      lampOn(g, surf(dir, 0.12, u * 0.78), surfNormal(dir, 0.12, u * 0.78), 0.06, redLamp);
    }
    lampOn(g, surf(dir, 0.92, 0), surfNormal(dir, 0.92, 0), 0.08, white);
    {
      // Emblem centred between the low lights and the bright red stripe
      const te = tAtY(dir, 0, (surf(dir, 0.12, 0).y + RJ_STRIPE_Y - RJ_STRIPE_H / 2) / 2);
      addEmblemAt(g, surf(dir, te, 0).addScaledVector(surfNormal(dir, te, 0), 0.006), surfNormal(dir, te, 0), 0.6); // lying flat on the sloping nose
    }
  }

  // Pantographs: the rear one raised to the contact wire, the front one lowered, each on
  // insulators over a base frame; the roof line between them on insulators of its own
  const roofTop = T.roofEdge + T.roofRise;
  const insulator = mat(0x9ba1a6, { roughness: 0.5 });
  const frameMat = mat(0x6c7176, { metalness: 0.4, roughness: 0.5 });
  const INSULATOR_H = 0.3;
  const frameTop = roofTop + 0.04;
  for (const [px, raised] of [
    [5.6, false],
    [-5.6, true],
  ] as const) {
    g.add(box(1.3, 0.06, 1.4, frameMat, px, frameTop - 0.03, 0));
    for (const ix of [-0.45, 0.45]) for (const z of [-0.5, 0.5]) g.add(mesh(new THREE.CylinderGeometry(0.05, 0.065, INSULATOR_H, 10), insulator, px + ix, frameTop + INSULATOR_H / 2, z));
    addPantograph(g, px, -Math.sign(px), raised, frameTop + INSULATOR_H);
  }
  // Roof line: a thin conductor 0.3 m over the roof, beside the middle, from base to base
  const lineY = roofTop + INSULATOR_H;
  const lineEnd = 5.6 - 0.55;
  g.add(cylX(0.018, 2 * lineEnd, mat(PANTOGRAPH_GREY, { metalness: 0.5, roughness: 0.4 }), 0, lineY, 0.3));
  const spans = Math.round((2 * lineEnd) / 1.7);
  for (let k = 0; k <= spans; k++) g.add(mesh(new THREE.CylinderGeometry(0.035, 0.045, INSULATOR_H, 10), insulator, -lineEnd + (2 * lineEnd * k) / spans, roofTop + INSULATOR_H / 2 - 0.02, 0.3));

  // Bogies: two axles each, with deeper side frames, springs and axle boxes
  const xs = [T.bogieX + T.bogieWheelbase / 2, T.bogieX - T.bogieWheelbase / 2, -T.bogieX + T.bogieWheelbase / 2, -T.bogieX - T.bogieWheelbase / 2];
  const { wheels } = addWheels(g, xs);
  for (const bx of [-T.bogieX, T.bogieX]) {
    for (const side of [-1, 1]) {
      const z = side * (consist.wheelZ + 0.22);
      g.add(box(T.bogieWheelbase + 1.1, 0.5, 0.14, dark, bx, RAIL_TOP + WHEEL_RADIUS + 0.15, z));
      for (const ax of [bx - T.bogieWheelbase / 2, bx + T.bogieWheelbase / 2]) {
        g.add(box(0.42, 0.34, 0.2, darker, ax, RAIL_TOP + WHEEL_RADIUS, z)); // axle box
        g.add(mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.32, 10), black, ax, RAIL_TOP + WHEEL_RADIUS + 0.38, z)); // spring
      }
    }
  }

  return { obj: g, offset: 0, wheels, rods: [], pivot: T.bogieX, rearBuffers };
}

/** The Taurus, drawing its power from the overhead line. */
export const TAURUS_LOCO: LocoType = {
  vehicle: 'loco', build: makeTaurus, powerSupply: 'overhead', form: () => [],
  lead: () => ({ width: TAURUS.width, length: 2 * TAURUS.half, bogieSpacing: 2 * TAURUS.bogieX, bufferSetback: ELECTRIC_BUFFER_SHORTEN }),
};
