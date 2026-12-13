import * as THREE from 'three';
import { flatOn, mat, mesh, meshFrom } from '../../util';
import { RAIL_TOP } from '../../railway';
import type { CarEnds, DoorCar, Panto, UnitType } from '../types';
import { consist } from '../consist';
import { BAND_GLASS, RJ } from '../liveries';
import { archRound, roundedRectGeo } from '../kit/parts';
import { bufferBlocks, type NoseCtx, type NoseType, plainSkirt, roundLamps } from '../kit/nose';
import { DESIRO_ML, desiroBlackBand, desiroCouplerY, desiroLayout, desiroLogo, desiroPane, makeDesiroCar } from '../kit/desiroCar';
import { flirtUnits, unitRun, unitsOfFour, type UnitSpec } from '../kit/units';

/**
 * The Desiro ML's body, cab and cab bogie: the body's bottom over the bogies (the low floor
 * between them: DESIRO_ML.skirt).
 */
const DESIRO_SPEC: UnitSpec = { dim: { bodyBottom: RAIL_TOP + 1.0, eaves: RAIL_TOP + 3.44, roofRise: 0.35, nose: 2.0, jointGap: 0.7, width: 2.82 }, cabExtra: 1.45, endBogie: 4.1 };
/**
 * The KISS's body, cab and cab bogie: the upper deck's roof about a semicircle up from the upper
 * windows' bottom (the eaves).
 */
const KISS_SPEC: UnitSpec = { dim: { bodyBottom: RAIL_TOP + 0.85, eaves: RAIL_TOP + 3.25, roofRise: 1.35, planRound: 0.45, nose: 2.4, jointGap: 0.7, width: 2.8 }, cabExtra: 1.2, endBogie: 5.0 };

/**
 * ÖBB Cityjet KISS (Stadler double-decker, 4.6 m tall): the Desiro ML's layout and
 * livery with an upper deck between the doors (a raised roof and a second window strip);
 * single-deck ends over the bogies.
 */
const KISS_L: typeof DESIRO_ML = {
  ...DESIRO_ML,
  lettering: 0xa9adb1,
  // No black band at the body's bottom: the red runs on down the skirt to its grey band
  redTop: 2.19, orangeTop: 1.83, orangeBottom: 1.19, blackTop: 0.85,
  win: [2.04, 2.88], strip: [1.13, 2.0], winW: 1.2, pillar: 0.45, endGap: 0.9, doorGap: 0.6, stripGap: 0.68,
  door: { w: 1.5, top: 2.77, paneW: 0.45, paneX: 0.38, pane: [1.15, 2.6] },
  bogieIn: 3.3, wheelbase: 2.6,
  screenBottom: 2.5,
  driverWin: { x: [2.3, 3.9], y: [2.2, 3.0] },
  coupler: 1.05, lamps: 1.5,
  skirt: 0.3, noseSkirt: 0.35,
  cabRaise: 0, hump: 0,
  letterCap: 0.5, letterGap: 0.15,
  upperStrip: [3.25, 4.0],
  skirtBand: { h: 0.35, color: 0x565857 },
  deck: { endTop: 4.2, beyondDoor: 3.0 },
  roofBox: false,
};
/**
 * ÖBB's Railjet KISS: the Cityjet KISS in Railjet colours: dark red above, a bright
 * red stripe along the bottom of the upper body, anthracite below it and on the roof
 * and doors, the lettering in bright red.
 */
const KISS_RJ_L: typeof DESIRO_ML = {
  ...KISS_L,
  white: RJ.red, red: RJ.bright, orange: RJ.anthracite, black: RJ.anthracite, roof: RJ.anthracite,
  // The lettering white, so it shows up against the dark red
  lettering: 0xffffff, logo: RJ.bright,
  glass: BAND_GLASS,
  orangeBottom: KISS_L.blackTop, // no lower red band: anthracite all the way down
  singleLeaf: true,
  outlinedDoors: true,
  // Its window: 43% of the leaf's width, centred, from 16% below the door's top to 37%
  // above its bottom
  door: (() => {
    const d = KISS_L.door;
    const bottom = KISS_L.skirt + (KISS_L.skirtBand?.h ?? 0);
    const h = d.top - bottom;
    return { ...d, paneW: 0.43 * d.w, paneX: 0, pane: [bottom + 0.37 * h, d.top - 0.16 * h] };
  })(),
};

/** How the KISS's units rank, best first, for flirtUnits: as the FLIRT's, but 4 before 3. */
const KISS_UNIT_RANK: Record<number, number> = { 6: 0, 4: 1, 3: 2, 5: 3 };

const DESIRO_NOSE: NoseType = {
  body: () => consist.desiro!.white,
  cabRaise: () => consist.desiro!.cabRaise,
  flankStripes: desiroFlankStripes,
  front: desiroFront,
  logo: desiroLogo,
  lamps: (c) => roundLamps(c, 0.7, () => RAIL_TOP + consist.desiro!.lamps),
  couplerY: desiroCouplerY,
  plough: { top: (c) => c.bb - 0.05 },
  extras: desiroExtras,
  skirt: desiroSkirt,
};
/** Raised at the inner end of the front car, folded at the inner end of the rear car; a railcar has both. */
const DESIRO_PANTOS = (i: number, m: number): [Panto, Panto] => [i === m - 1 ? 'folded' : null, i === 0 ? 'raised' : null];
const DESIRO_UNIT = {
  ownBogies: true,
  pantos: DESIRO_PANTOS,
  // Up to just under the roof at the cars' ends
  joint: (): [number, number] => [consist.dim.bodyBottom + 0.05, (consist.desiro!.deck ? RAIL_TOP + consist.desiro!.deck.endTop : consist.dim.eaves + consist.dim.roofRise) - 0.05],
  build: makeDesiroCar, doors: (c: DoorCar) => desiroLayout(c).doors, single: (c: CarEnds) => desiroLayout(c).single, inset: (c: CarEnds, front: boolean) => desiroLayout(c)[front ? 'insetFront' : 'insetRear'] };

// Nose hooks for the Desiro ML and KISS (measurements: consist.desiro)

function desiroFlankStripes(c: NoseCtx): void {
  const { bb, flankStripe } = c;
  const L = consist.desiro!;
  flankStripe(RAIL_TOP + L.orangeTop, RAIL_TOP + L.redTop, L.red);
  flankStripe(RAIL_TOP + L.orangeBottom, RAIL_TOP + L.orangeTop, L.orange);
  flankStripe(RAIL_TOP + L.blackTop, RAIL_TOP + L.orangeBottom, L.red);
  if (RAIL_TOP + L.blackTop - bb > 0.005) flankStripe(bb, RAIL_TOP + L.blackTop, L.black);
}
function desiroFront(c: NoseCtx): void {
  const { D, glass, tAtY, patch } = c;
  // Red lower front, level with the side bands' top all the way round; the black band
  // along the bottom; a big black windscreen surround with the glass in it, carried on up
  // over the top and back along the raised cab roof
  const L = consist.desiro!;
  patch(() => 0, (u) => tAtY(u, RAIL_TOP + L.redTop), -1, 1, 0.006, mat(L.red, { roughness: 0.45 }));
  desiroBlackBand(c);
  // Double-decker: as wide as the roof's dark stripe, which it runs into: out to where the
  // arch reaches the flat ends' height
  const kd = L.deck ? (RAIL_TOP + L.deck.endTop - D.eaves) / D.roofRise : 0;
  const uSurround = L.deck ? Math.sqrt(Math.max(0, 1 - kd * kd)) : 0.86;
  const panelY = RAIL_TOP + L.screenBottom;
  patch((u) => tAtY(u, panelY), () => 1, -uSurround, uSurround, 0.01, mat(L.black, { roughness: 0.4 }));
  patch((u) => tAtY(u, panelY + 0.08), () => 0.83, -(uSurround - 0.06), uSurround - 0.06, 0.016, glass);
}
function desiroExtras(c: NoseCtx): void {
  const { g, W, D, xF, xR, dir, eavesN, rise, pr, couplerY, surf } = c;
  bufferBlocks(c, 1.0, couplerY, 0.42, 0.34);
  const L = consist.desiro!;
  // The driver's side window on each flank, just behind the nose
  const DW = L.driverWin;
  const [w0, w1] = DW.y.map((h) => RAIL_TOP + h);
  const pane = desiroPane();
  const add = flatOn(g, W / 2);
  for (const side of [-1, 1]) add(roundedRectGeo(DW.x[1] - DW.x[0], w1 - w0, 0.08), pane, xF - dir * (DW.x[0] + DW.x[1]) / 2, (w0 + w1) / 2, side, 0.012);
  // Not on the KISS, whose nose reaches the full roof height
  if (L.hump <= 0) return;
  // The cab's raised, arched roof carried back behind the nose, then dropping
  // straight down to the flat roof: the arch (its sides upright down to the flat roof)
  // extruded back over consist.desiro.hump, closed by an upright end
  const flatTop = D.eaves + D.roofRise;
  const P: [number, number][] = []; // (z, height)
  P.push([-W / 2, flatTop]);
  for (let i = 0; i <= 24; i++) {
    const a = Math.PI - (i / 24) * Math.PI;
    P.push([(Math.cos(a) * W) / 2, eavesN + Math.sin(a) * rise]);
  }
  P.push([W / 2, flatTop]);
  const x0 = xR;
  const x1 = xR - dir * L.hump;
  const pos: number[] = [];
  const idx: number[] = [];
  // Its front follows the nose's top edge, set back at the corners by the rounding, so
  // the raised roof's corners don't stick out over the nose
  for (const [z, h] of P) pos.push(x0 - dir * pr * archRound(THREE.MathUtils.clamp((2 * z) / W, -1, 1)), h, z);
  for (const [z, h] of P) pos.push(x1, h, z);
  for (let i = 0; i < P.length - 1; i++) idx.push(i, P.length + i, i + 1, P.length + i, P.length + i + 1, i + 1);
  // The upright end: a fan from the middle of its bottom edge
  const c0 = pos.length / 3;
  pos.push(x1, flatTop, 0);
  for (let i = 0; i < P.length - 1; i++) idx.push(c0, P.length + i, P.length + i + 1);
  g.add(meshFrom(pos, idx, mat(L.white, { roughness: 0.45, side: THREE.DoubleSide }), true));
  // The windscreen's black surround carried on along its arched top, as wide as on the
  // front, back to the drop
  {
    const U = 0.87; // a touch wider than the surround on the front, covering its edge
    const a0 = Math.acos(U);
    const arch: [number, number][] = [];
    for (let i = 0; i <= 20; i++) {
      const a = Math.PI - a0 - (i / 20) * (Math.PI - 2 * a0);
      arch.push([(Math.cos(a) * W) / 2, eavesN + Math.sin(a) * rise + 0.01]);
    }
    const bp: number[] = [];
    const bi: number[] = [];
    // Its front edge laps a little forward over the front's surround so no seam shows
    for (const [z, h] of arch) bp.push(surf(0.97, (2 * z) / W).x, h, z);
    for (const [z, h] of arch) bp.push(x1, h, z);
    for (let i = 0; i < arch.length - 1; i++) bi.push(i, arch.length + i, i + 1, arch.length + i, arch.length + i + 1, i + 1);
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
    bg.setIndex(bi);
    bg.computeVertexNormals();
    const bm = mesh(bg, mat(L.black, { roughness: 0.4, side: THREE.DoubleSide }));
    bm.castShadow = false;
    g.add(bm);
  }
}
function desiroSkirt(c: NoseCtx): void {
  plainSkirt(c, c.bb - (RAIL_TOP + consist.desiro!.noseSkirt), consist.desiro!.black);
}

const desiroFamily = (spec: UnitType['spec'], form: UnitType['form'], L: typeof DESIRO_ML): UnitType => ({ ...DESIRO_UNIT, powerSupply: 'overhead', nose: DESIRO_NOSE, spec, form, desiro: L, endWheelbase: L.wheelbase, driverWindow: () => (L.driverWin.x[0] + L.driverWin.x[1]) / 2 });
export const DESIRO = desiroFamily(DESIRO_SPEC, unitRun(unitsOfFour), DESIRO_ML);
export const KISS = desiroFamily(KISS_SPEC, unitRun((n) => flirtUnits(n, KISS_UNIT_RANK)), KISS_L);
export const RJ_KISS = desiroFamily(KISS_SPEC, unitRun((n) => flirtUnits(n, KISS_UNIT_RANK)), KISS_RJ_L);
