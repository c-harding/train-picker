import * as THREE from 'three';
import { box, cylX, mat, mesh } from '../../util';
import { RAIL_TOP } from '../../railway';
import type { Car, LocoType } from '../types';
import { consist } from '../consist';
import { addHangingCoupling, addSnowplough, COUPLING_Y, curveRoofEnd, ELECTRIC_BUFFER_SHORTEN, HOOK_REACH, lampMaterial, SKIRT } from '../kit/parts';
import { addLocoEmblem } from '../kit/lettering';
import { addRoundBuffers, ROUND_HEAD, type SideBuffer } from '../kit/buffers';
import { addWheels, WHEEL_RADIUS } from '../kit/wheels';
import { addPantograph, PANTOGRAPH_GREY } from '../kit/pantograph';
import { CAB_NOSE_LEN, cabNose, type CabNose, cabNoseBand, cabNoseLamps, cabSideWindow, cabWindscreen, noseCurve } from '../kit/cabNose';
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

  // The body starts at the bottom of the solebar band; its noses' surfaces continue the roof's arch
  const base = T.solebarBottom;
  const noses = ([1, -1] as const).map((dir) => cabNose(g, noseCurve(dir * front, dir * noseTop, base, T.roofEdge), { dir, floor: base, eaves: T.roofEdge, roofRise: T.roofRise, W, castShadow: true }));
  const [ahead, behind] = noses;

  // Red body: the side outline extruded across the width
  const profile = new THREE.Shape();
  const sidePts = (n: CabNose) => Array.from({ length: 21 }, (_, i) => n.sidePoint(i / 20));
  profile.moveTo(-front + T.roofRise, base);
  profile.lineTo(front - T.roofRise, base);
  for (const p of sidePts(ahead).slice(1)) profile.lineTo(p.x, p.y);
  profile.lineTo(-noseTop, T.roofEdge);
  for (const p of sidePts(behind).reverse().slice(1)) profile.lineTo(p.x, p.y);
  profile.closePath();
  g.add(mesh(new THREE.ExtrudeGeometry(profile, { depth: W, bevelEnabled: false }).translate(0, 0, -W / 2), red));
  for (const n of noses) n.patch(0, 1, -1, 1, 0, red);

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

  // Windscreens, the grey roof carried on down the nose to their black band (on the Railjet just
  // the middle stripe); side windows as long as the driving trailer's, so both ends of the train match
  for (const n of noses) {
    cabWindscreen(n, black, glass, 0.022, dark, !bands);
    cabSideWindow(n, cabWindowLen, 0.07, black, 0.006);
    cabSideWindow(n, cabWindowLen, 0, sideGlass, 0.012);
  }

  // Bands along the whole length and round the noses
  const band = (y0: number, y1: number, material: THREE.Material) => {
    const sideX = (n: CabNose) => (y: number) => n.sidePoint(n.tAtY(1, y)).x;
    cabNoseBand(ahead, y0, y1, material, sideX(behind));
    behind.patch((u) => behind.tAtY(u, y0), (u) => behind.tAtY(u, y1), -1, 1, 0.006, material);
  };
  if (bands) {
    const greyTop = RJ_STRIPE_Y - RJ_STRIPE_H / 2;
    band(base, greyTop, mat(bands.below, { roughness: 0.5 }));
    band(greyTop, greyTop + RJ_STRIPE_H, mat(bands.stripe, { roughness: 0.45 })); // in line with the coaches' stripe
  } else {
    // Taurus: the dark grey solebar band along the bottom, carried round the nose
    band(base, T.bodyBottom, dark);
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
    const n = dir > 0 ? ahead : behind;
    const bodyAt = (z: number) => n.surf(n.tAtY(z / (W / 2), COUPLING_Y), z / (W / 2)).x - dir * 0.02;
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
    // Lights at both ends, so it can be driven either way. At the front the white ones are lit;
    // the rear end is coupled to the train, so all off.
    cabNoseLamps(n, 1.0 / (W / 2), lampMaterial('white', dir > 0), lampMaterial('red', false));
  }

  addTaurusPantographs(g);
  const wheels = addTaurusBogies(g, dark, darker, black);

  return { obj: g, offset: 0, wheels, rods: [], pivot: T.bogieX, rearBuffers };
}

/**
 * Pantographs: the rear one raised to the contact wire, the front one lowered, each on
 * insulators over a base frame; the roof line between them on insulators of its own.
 */
function addTaurusPantographs(g: THREE.Group): void {
  const T = TAURUS;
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

}

/** Bogies: two axles each, with deeper side frames, springs and axle boxes. Returns the wheels. */
function addTaurusBogies(g: THREE.Group, dark: THREE.Material, darker: THREE.Material, black: THREE.Material): Car['wheels'] {
  const T = TAURUS;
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
  return wheels;
}

/** The Taurus, drawing its power from the overhead line. */
export const TAURUS_LOCO: LocoType = {
  vehicle: 'loco', build: makeTaurus, powerSupply: 'overhead', form: () => [],
  lead: () => ({ width: TAURUS.width, length: 2 * TAURUS.half, bogieSpacing: 2 * TAURUS.bogieX, bufferSetback: ELECTRIC_BUFFER_SHORTEN }),
};
