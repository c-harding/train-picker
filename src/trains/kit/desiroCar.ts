import * as THREE from 'three';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';
import { letterFont, letterGeometry } from '../../wallLetters';
import { box, flatOn, mat, mesh, meshFrom } from '../../util';
import { RAIL_TOP } from '../../railway';
import { stock } from '../../stock';
import type { Car, CarEnds, Panto, UnitCar } from '../types';
import { consist, lastOfTrain } from '../consist';
import { archRound, curveRoofEnd, roundedRect, SKIRT } from './parts';
import { addSideLetters } from './lettering';
import { addUnitPantograph, FOLDED_PANTO_REACH } from './pantograph';
import { bogieInset, UNIT_WHEEL_R, unitBody, unitDoors, unitRunningGear } from './units';
import { buildNose, type NoseCtx, noseEmblem, noseRound } from './nose';

/** How far a window row's black surround reaches beyond its panes. */
export const WIN_SURROUND = 0.05;

/** (Allegra) Where the roof's grey starts, above the rails (the arch below it is red). */
export const ALLEGRA_GREY_FROM = 3.15;

/** The Desiro ML family's livery and layout (by default the ÖBB VMOBIL car's); heights above the rails. */
export const DESIRO_ML = {
  white: 0xe6e5df, red: 0xe53b36, orange: 0xec5638, black: 0x1b1b1c, roof: 0xc5c7c9, lettering: 0x4b4d50, logo: 0xe2231a,
  /** The side windows' glass. */
  glass: 0x1f262d,
  /** Side bands: red, then orange-red, then red, then black down to the body's bottom. */
  redTop: 2.59, orangeTop: 2.05, orangeBottom: 1.43, blackTop: 1.16,
  /** Windows towards the car ends, and the lower strip between the doors. */
  win: [1.88, 2.99], strip: [1.52, 2.62], winW: 1.84, pillar: 0.43, endGap: 0.76, doorGap: 0.84, stripGap: 0.68,
  /** Doors: width, top, each leaf's window (width, centre from the door's middle, bottom and top). */
  door: { w: 1.4, top: 3.29, paneW: 0.44, paneX: 0.36, pane: [1.8, 3.06] },
  /** Door centres in from each body end, as a fraction of a middle car's body. */
  doorInset: 0.271,
  /** Closest two doors may be (centre to centre): a door's width plus room for one window between. */
  minDoorPitch: 4.0,
  /** Bogie centres in from a car's end (at a gangway), and their wheelbase. */
  bogieIn: 3.5, wheelbase: 2.2,
  /** Nose: the windscreen's bottom. */
  screenBottom: 2.32,
  /** The driver's side window: from / to (in from the nose tip), bottom / top. */
  driverWin: { x: [2.2, 2.8], y: [2.54, 3.22] },
  coupler: 1.1, lamps: 1.74,
  /** Low floor: the side comes down to this between the bogies (black, diagonal at its ends). */
  skirt: 0.71,
  /** Bottom of the black nose skirt. */
  noseSkirt: 0.4,
  /** The cab's arched roof: raised this much above the flat roof, over the nose and `hump` behind it, then dropping straight down. */
  cabRaise: 0.45, hump: 1.0,
  /** Cap height of the lettering between the doors, and how far above the strip it sits. */
  letterCap: 0.6, letterGap: 0.06,
  /** Double-deckers (the KISS): the upper deck's window strip (bottom, top), from door centre to door centre. */
  upperStrip: null as number[] | null,
  /** Double-deckers: the single-deck ends' flat roof height, and how far the deck's arched roof reaches past the doors' outer edges at a gangway end. */
  deck: null as { endTop: number; beyondDoor: number } | null,
  /** An air-conditioning box in the middle of the roof. */
  roofBox: true,
  /** An arched roof all along, matching the nose's top (rather than a flat one). */
  archedRoof: false,
  /** Doors of a single leaf (one window, centred) rather than a pair. */
  singleLeaf: false,
  /** The doors in a black border like the side windows' (their tops level with them). */
  doorBorder: false,
  /** The doors' colour (null: the livery's black). */
  doorColor: null as number | null,
  /** (Allegra) A big cab side window and a driver's door behind it: centre in from the nose tip, width, bottom / top; and the window's bottom / top. */
  cabDoor: null as { centre: number; w: number; y: number[]; win: number[] } | null,
  /** The skirt in the body's lowest colour, with a grey band this deep along its bottom (the doors stop on it); null: all black. */
  skirtBand: null as { h: number; color: number } | null,
  /** Doors in the body's colours (its bands carried across them), outlined in white, rather than plain black. */
  outlinedDoors: false,
};

/** Gap between a Desiro ML wheel and the top of the low-floor skirt's diagonal end. */
const DESIRO_SKIRT_CLEAR = 0.35;

/** Samples across a double-decker's arched roof (shared, so its parts' curves match). */
const DECK_U = 32;

/**
 * A double-decker car's upper deck (local x): from a cab's nose, or at a gangway end to beyondDoor
 * past the door, leaving a flat roof long enough for a folded pantograph there.
 */
function deckSpan(c: UnitCar): [number, number] {
  const L = consist.desiro!;
  const dk = L.deck!;
  const [xa, xb] = unitBody(c);
  const ds = unitDoors(c);
  const flatMin = (panto: Panto) => (panto ? 1.0 + FOLDED_PANTO_REACH + 0.25 : 0.5);
  const a = c.cabRear ? xa : Math.max(xa + flatMin(c.pantoRear), ds[0] - L.door.w / 2 - dk.beyondDoor);
  const b = c.cabFront ? xb : Math.min(xb - flatMin(c.pantoFront), ds[ds.length - 1] + L.door.w / 2 + dk.beyondDoor);
  return [a, b];
}

/** How far back a cab's windscreen cuts into an arched roof's end at each z across (front: at xb; rear: at xa). */
type RoofCuts = { front?: (z: number) => number; rear?: (z: number) => number };
/**
 * An arched roof from xa to xb (at a cab following the nose's rounded top), with wells let into
 * it: over each well's length the middle (within h of the centre line) drops to a flat floor at greyFrom.
 */
function addArchedRoof(g: THREE.Group, xa: number, xb: number, cabRear: boolean, cabFront: boolean, wells: { x0: number; x1: number; h: number }[], roofMat: THREE.Material, floorMat: THREE.Material, endMat?: THREE.Material, greyFrom = consist.dim.eaves, cuts: RoofCuts = {}): void {
  const D = consist.dim;
  const W = D.width;
  const hw = W / 2;
  const archY = (z: number) => D.eaves + D.roofRise * Math.sqrt(Math.max(0, 1 - (z / hw) ** 2));
  // The arch is in the body's colour below greyFrom, the roof's grey above: zg is where it
  // crosses that height; the wells' floors are level with it
  const zg = hw * Math.sqrt(Math.max(0, 1 - ((greyFrom - D.eaves) / D.roofRise) ** 2));
  const floorY = greyFrom;
  // (seen from either side, but casting shadows from the front only: curving away from the sun, its
  // back faces in the shadow map would streak it with acne)
  const dbl = (m: THREE.Material) => {
    const s = m as THREE.MeshStandardMaterial;
    return new THREE.MeshStandardMaterial({ color: s.color, roughness: s.roughness, metalness: s.metalness, side: THREE.DoubleSide, shadowSide: THREE.FrontSide });
  };
  const roofD = dbl(roofMat);
  const lowerD = dbl(endMat ?? roofMat);
  const add = (geo: THREE.BufferGeometry, m: THREE.Material) => {
    geo.computeVertexNormals();
    g.add(mesh(geo, m));
  };
  // A strip of the arch from z0 to z1, between x0 and x1, split where the colour changes
  const strip = (x0: number, x1: number, z0: number, z1: number) => {
    const cuts = [z0, ...[-zg, zg].filter((z) => z > z0 + 1e-6 && z < z1 - 1e-6), z1];
    for (let i = 0; i < cuts.length - 1; i++) strip1(x0, x1, cuts[i], cuts[i + 1], Math.abs((cuts[i] + cuts[i + 1]) / 2) < zg ? roofD : lowerD);
  };
  const strip1 = (x0: number, x1: number, z0: number, z1: number, m: THREE.Material) => {
    const n = Math.max(2, Math.ceil(((z1 - z0) / W) * 40));
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= n; i++) {
      const z = z0 + ((z1 - z0) * i) / n;
      pos.push(x0, archY(z), z, x1, archY(z), z);
      if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    if (cabRear && Math.abs(x0 - xa) < 1e-6) curveRoofEnd(geo, x0, 1, hw, noseRound());
    if (cabFront && Math.abs(x1 - xb) < 1e-6) curveRoofEnd(geo, x1, -1, hw, noseRound());
    // cut back diagonally where a windscreen's border runs up into it
    const pa = geo.attributes.position;
    for (let k = 0; k < pa.count; k++) {
      const z = pa.getZ(k);
      if (cuts.front && cabFront && Math.abs(pa.getX(k) - xb) < 1e-6) pa.setX(k, xb - cuts.front(z));
      else if (cuts.rear && cabRear && Math.abs(pa.getX(k) - xa) < 1e-6) pa.setX(k, xa + cuts.rear(z));
    }
    add(geo, m);
  };
  // The upright face of the arch across x, from |z| = h0 out to h1 (above the eaves)
  const face = (x: number, h0: number, h1: number) => {
    for (const s of [-1, 1]) {
      const pts: THREE.Vector2[] = [new THREE.Vector2(s * h0, floorY)];
      const n = 12;
      for (let i = 0; i <= n; i++) {
        const z = h0 + ((h1 - h0) * i) / n;
        pts.push(new THREE.Vector2(s * z, archY(z)));
      }
      pts.push(new THREE.Vector2(s * h1, floorY));
      add(new THREE.ShapeGeometry(new THREE.Shape(pts)).rotateY(-Math.PI / 2).translate(x, 0, 0), roofD);
    }
  };
  const xs = [...new Set([xa, xb, ...wells.flatMap((w) => [w.x0, w.x1])].filter((x) => x >= xa && x <= xb))].sort((a, b) => a - b);
  const depth = (x0: number, x1: number) => Math.max(0, ...wells.filter((w) => w.x0 <= x0 + 1e-6 && w.x1 >= x1 - 1e-6).map((w) => w.h));
  let prev = 0;
  for (let i = 0; i < xs.length - 1; i++) {
    const [x0, x1] = [xs[i], xs[i + 1]];
    if (x1 - x0 < 1e-6) continue;
    const h = depth(x0, x1);
    if (h !== prev) face(x0, Math.min(h, prev), Math.max(h, prev));
    if (h === 0) strip(x0, x1, -hw, hw);
    else {
      if (h < hw - 1e-6) {
        strip(x0, x1, -hw, -h);
        strip(x0, x1, h, hw);
      }
      g.add(box(x1 - x0, 0.01, 2 * h, floorMat, (x0 + x1) / 2, floorY + 0.005, 0)); // the well's floor
      for (const s of [-1, 1]) {
        // its side walls, up to the arch
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute([x0, floorY, s * h, x1, floorY, s * h, x0, archY(h), s * h, x1, archY(h), s * h], 3));
        geo.setIndex([0, 1, 2, 1, 3, 2]);
        add(geo, roofD);
      }
    }
    prev = h;
  }
  if (prev) face(xs[xs.length - 1], 0, prev);
  // Closing the arch at a gangway end (in the body's colour, like the end wall below)
  const endD = dbl(endMat ?? roofMat);
  for (const [x, cab] of [[xa, cabRear], [xb, cabFront]] as const) {
    if (cab) continue;
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 32; i++) {
      const z = -hw + (2 * hw * i) / 32;
      pts.push(new THREE.Vector2(z, archY(z)));
    }
    add(new THREE.ShapeGeometry(new THREE.Shape(pts)).rotateY(-Math.PI / 2).translate(x, 0, 0), endD);
  }
}

/** How far out from the body side the windows' black surrounds sit. */
const WIN_OUT = 0.02;

/** How far lettering on the arched roof stands out from it. */
const ARCH_LETTER_OUT = 0.004;

const aboveRail = (h: number) => RAIL_TOP + h;

/** What the parts of one Desiro ML car share. */
type DesiroCar = {
  c: UnitCar;
  g: THREE.Group;
  L: typeof DESIRO_ML;
  onSide: ReturnType<typeof flatOn>;
  /** The body's ends (local x). */
  xa: number;
  xb: number;
  /** Where the flat sides end: at a cab, where the nose's flanks begin (set back by the rounding). */
  sa: number;
  sb: number;
  /** The flat roof's height (a double-decker's: its single-deck ends'). */
  flatTop: number;
  doors: number[];
  glass: THREE.MeshStandardMaterial;
  frameMat: THREE.MeshStandardMaterial;
  whiteMat: THREE.MeshStandardMaterial;
  roofMat: THREE.MeshStandardMaterial;
};

/** A car of the Desiro ML family, built to consist.desiro's livery and layout. */
export function makeDesiroCar(c: UnitCar, index: number): Car {
  const D = consist.dim;
  const L = consist.desiro!;
  const g = new THREE.Group();
  const dark = mat(0x34383c, { roughness: 0.7 });
  const glass = mat(L.glass, { roughness: 0.15, metalness: 0.3, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const frameMat = mat(L.black, { roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const [xa, xb] = unitBody(c);
  const k: DesiroCar = {
    c, g, L, onSide: flatOn(g, D.width / 2), xa, xb,
    sa: c.cabRear ? xa + noseRound() : xa,
    sb: c.cabFront ? xb - noseRound() : xb,
    flatTop: L.deck ? aboveRail(L.deck.endTop) : D.eaves + D.roofRise,
    doors: unitDoors(c),
    glass, frameMat,
    whiteMat: mat(L.white, { roughness: 0.45 }),
    roofMat: mat(L.roof, { roughness: 0.55 }),
  };
  const { sa, sb, flatTop } = k;

  // Under an arched roof (a double-decker's, or one all along) the walls stop at the eaves
  const bodyTop = L.deck || L.archedRoof ? D.eaves : flatTop;
  g.add(box(sb - sa, bodyTop - D.bodyBottom, D.width, k.whiteMat, (sa + sb) / 2, (D.bodyBottom + bodyTop) / 2, 0));
  const [deckA, deckB] = L.deck ? deckSpan(c) : [0, 0];
  const buildRoof = L.archedRoof ? archedRoofBuilder(k) : null;
  if (!L.deck && !L.archedRoof) addFlatRoof(k, sa, sb);
  if (L.deck && !c.cabRear) addFlatRoof(k, sa, deckA);
  if (L.deck && !c.cabFront) addFlatRoof(k, deckB, sb);
  addBands(k);
  if (L.roofBox) g.add(box(Math.min(5, (xb - xa) * 0.22), 0.34, 1.6, mat(0x55595d, { roughness: 0.6 }), (xa + xb) / 2, flatTop + 0.17, 0));
  if (L.deck) addDeckArch(k, deckA, deckB);
  addSkirts(k);
  addDoors(k);
  const [outerA, outerB] = addWindows(k);
  if (L.upperStrip && k.doors.length > 1) addUpperDeckStrip(k, L.upperStrip);
  addLettering(k, outerA, outerB);

  // Cabs (only the train's very front and rear show lights)
  const cutFront = c.cabFront ? buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false, bogieIn: bogieInset(c, true) }).roofCut : null;
  const cutRear = c.cabRear ? buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index), bogieIn: bogieInset(c, false) }).roofCut : null;
  buildRoof?.({ front: cutFront ?? undefined, rear: cutRear ?? undefined });
  addPantographs(k);

  return unitRunningGear(g, c, dark);
}

/**
 * The flat roof from a0 to b0. A double-decker's single-deck end is the deck's arched
 * cross-section cut off at the flat roof.
 */
function addFlatRoof(k: DesiroCar, a0: number, b0: number): void {
  const { g, L, flatTop, roofMat } = k;
  const D = consist.dim;
  const W = D.width;
  if (b0 - a0 < 0.01) return;
  if (!L.deck) {
    // of no height (the walls already reach the roof), yet it shades the roof's edges as a shadow caster
    g.add(box(b0 - a0, 0, W, k.whiteMat, (a0 + b0) / 2, flatTop, 0));
    g.add(box(b0 - a0, 0.01, W - 0.04, roofMat, (a0 + b0) / 2, flatTop + 0.005, 0));
    return;
  }
  // sampled at the arch's points (DECK_U) and smooth-shaded so the two curves match where they meet
  const kc = (flatTop - D.eaves) / D.roofRise;
  const uc = Math.sqrt(Math.max(0, 1 - kc * kc));
  const archY = (u: number) => D.eaves + D.roofRise * Math.sqrt(Math.max(0, 1 - u * u));
  const grid = Array.from({ length: DECK_U + 1 }, (_, i) => -1 + (2 * i) / DECK_U);
  const sideMesh = (us: number[]) => {
    const pos: number[] = [];
    const idx: number[] = [];
    for (const x of [a0, b0]) for (const u of us) pos.push(x, archY(u), (u * W) / 2);
    const P = us.length;
    for (let i = 0; i < P - 1; i++) idx.push(i, P + i, i + 1, P + i, P + i + 1, i + 1);
    g.add(meshFrom(pos, idx, mat(L.white, { roughness: 0.45, side: THREE.DoubleSide }), true));
  };
  sideMesh([...grid.filter((u) => u < -uc), -uc]);
  sideMesh([uc, ...grid.filter((u) => u > uc)]);
  const prof = [...grid.filter((u) => u < -uc), -uc, uc, ...grid.filter((u) => u > uc)].map((u) => new THREE.Vector2((u * W) / 2, archY(u)));
  for (const x of [a0, b0]) g.add(mesh(new THREE.ShapeGeometry(new THREE.Shape(prof)).rotateY(Math.PI / 2).translate(x, 0, 0), mat(L.white, { roughness: 0.45, side: THREE.DoubleSide })));
  g.add(box(b0 - a0, 0.01, uc * W - 0.04, roofMat, (a0 + b0) / 2, flatTop + 0.005, 0));
}

/**
 * An arched roof all along, with a well for each pantograph: wide where its cross-bar lies,
 * narrower down the middle for its arm. Returns its builder, given how far the noses'
 * windscreens cut back into it.
 */
function archedRoofBuilder(k: DesiroCar): (cuts: RoofCuts) => void {
  const { c, g, L, xa, xb, roofMat } = k;
  const D = consist.dim;
  const wells: { x0: number; x1: number; h: number }[] = [];
  const well = (x: number, knee: number) => {
    // the cross-bar's: across the grey roof, out to where the red begins
    const zg = (D.width / 2) * Math.sqrt(Math.max(0, 1 - ((RAIL_TOP + ALLEGRA_GREY_FROM - D.eaves) / D.roofRise) ** 2));
    wells.push({ x0: x - 0.35, x1: x + 0.35, h: zg });
    wells.push({ x0: Math.min(x, x + knee * 1.95), x1: Math.max(x, x + knee * 1.95), h: 0.55 });
  };
  if (c.pantoFront) well(xb - 1.0, -1);
  if (c.pantoRear) well(xa + 1.0, 1);
  // the wells' floors in the roof's grey too
  return (cuts) => addArchedRoof(g, xa, xb, c.cabRear, c.cabFront, wells, roofMat, roofMat, mat(L.white, { roughness: 0.45 }), RAIL_TOP + ALLEGRA_GREY_FROM, cuts);
}

/** The livery's bands along both sides. */
function addBands(k: DesiroCar): void {
  const { g, L, sa, sb } = k;
  const D = consist.dim;
  const band = (y0: number, y1: number, color: number) => {
    if (y1 - y0 < 0.005) return; // an empty band: none, rather than a hairline
    if (color === L.white) return; // (in the body's own colour: none, rather than a step where it ends)
    const m0 = mat(color, { roughness: 0.45, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    for (const side of [-1, 1]) g.add(box(sb - sa, y1 - y0, 0.01, m0, (sa + sb) / 2, (y0 + y1) / 2, side * (D.width / 2 + 0.004)));
  };
  band(aboveRail(L.orangeTop), aboveRail(L.redTop), L.red);
  band(aboveRail(L.orangeBottom), aboveRail(L.orangeTop), L.orange);
  band(aboveRail(L.blackTop), aboveRail(L.orangeBottom), L.red);
  band(D.bodyBottom, aboveRail(L.blackTop), L.black);
}

/**
 * A double-decker's upper deck's arched roof from deckA to deckB, carried on from the nose or, at
 * a gangway end, dropping straight down to the single-deck end's flat roof; a dark stripe along its top.
 */
function addDeckArch(k: DesiroCar, deckA: number, deckB: number): void {
  const { c, g, L, flatTop } = k;
  const D = consist.dim;
  const W = D.width;
  const rise = D.roofRise;
  const eaves = D.eaves;
  const U = DECK_U;
  const arch = (u0: number, u1: number, out: number, material: THREE.Material) => {
    const pos: number[] = [];
    const idx: number[] = [];
    for (const [si, x0] of [[0, deckA], [1, deckB]] as const) {
      for (let i = 0; i <= U; i++) {
        const u = u0 + ((u1 - u0) * i) / U;
        let x = x0;
        // at a cab the roof's end follows the nose's rounded top, set back at the corners
        if (si === 0 && c.cabRear) x += noseRound() * archRound(u);
        if (si === 1 && c.cabFront) x -= noseRound() * archRound(u);
        pos.push(x, eaves + rise * Math.sqrt(Math.max(0, 1 - u * u)) + out, (u * W) / 2 * (1 + out / (W / 2)));
        if (si && i) idx.push(i - 1, U + 1 + i - 1, i, U + 1 + i - 1, U + 1 + i, i);
      }
    }
    const m = meshFrom(pos, idx, material, !out);
    // long thin triangles curving away from the sun: as a receiver they'd streak themselves with acne
    m.receiveShadow = false;
    g.add(m);
  };
  // the dark stripe as wide as the flat ends' tops: out to where the arch reaches their height
  const kc = (flatTop - eaves) / rise;
  const uc = Math.sqrt(Math.max(0, 1 - kc * kc));
  arch(-1, 1, 0, mat(L.white, { roughness: 0.45, side: THREE.DoubleSide }));
  arch(-uc, uc, 0.012, mat(0x2b2b2d, { roughness: 0.6, side: THREE.DoubleSide }));
  // The upright end at each drop: the arch's part above the flat roof
  for (const [x, cab] of [[deckA, c.cabRear], [deckB, c.cabFront]] as const) {
    if (cab) continue;
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= U; i++) {
      const u = -uc + (2 * uc * i) / U;
      pts.push(new THREE.Vector2((u * W) / 2, eaves + rise * Math.sqrt(Math.max(0, 1 - u * u))));
    }
    const geo = new THREE.ShapeGeometry(new THREE.Shape(pts)).rotateY(Math.PI / 2).translate(x, 0, 0);
    g.add(mesh(geo, mat(L.white, { roughness: 0.45, side: THREE.DoubleSide })));
  }
}

/**
 * Skirts down to L.skirt: the low floor between the bogies, and at a gangway end from beyond the
 * wheels to the body's end, where there's room; diagonal by the wheels.
 */
function addSkirts(k: DesiroCar): void {
  const { c, g, L, xa, xb } = k;
  const W = consist.dim.width;
  const bb = consist.dim.bodyBottom;
  const skirtY = aboveRail(L.skirt);
  // articulated: at a gangway end the shared bogie (2.7 m wheelbase) sits on the joint
  const own = !!consist.unit?.ownBogies;
  const single = own && desiroLayout(c).single;
  const inset = (front: boolean) => (own || (front ? c.cabFront : c.cabRear) ? bogieInset(c, front) : 0);
  const halfBase = (front: boolean) => (single ? 0 : !own && !(front ? c.cabFront : c.cabRear) ? 2.7 / 2 : L.wheelbase / 2);
  const clear = halfBase(true) + UNIT_WHEEL_R + DESIRO_SKIRT_CLEAR;
  const clearRear = halfBase(false) + UNIT_WHEEL_R + DESIRO_SKIRT_CLEAR;
  const rearAxle = -(c.len / 2 - inset(false));
  const frontAxle = c.len / 2 - inset(true);
  const slant = (bb - skirtY) * SKIRT.lean;
  const SB = L.skirtBand;
  const lowest = L.orangeBottom > L.blackTop ? L.red : L.orange;
  const skirtMat = mat(SB ? lowest : L.black, { roughness: 0.5 });
  const bandMat = SB ? mat(SB.color, { roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }) : null;
  const panel = (a: number, b: number, diagA: boolean, diagB: boolean) => {
    if (b - a < (diagA ? slant : 0) + (diagB ? slant : 0) + 0.3) return; // no room
    // its outline from height y0 up to y1, the diagonal ends following the full panel's
    const inset = (yy: number) => (slant * (bb - yy)) / (bb - skirtY);
    const outline = (y0: number, y1: number) =>
      new THREE.Shape([
        new THREE.Vector2(a + (diagA ? inset(y1) : 0), y1),
        new THREE.Vector2(b - (diagB ? inset(y1) : 0), y1),
        new THREE.Vector2(b - (diagB ? inset(y0) : 0), y0),
        new THREE.Vector2(a + (diagA ? inset(y0) : 0), y0),
      ]);
    g.add(mesh(new THREE.ExtrudeGeometry(outline(skirtY, bb + 0.01), { depth: W, bevelEnabled: false }).translate(0, 0, -W / 2), skirtMat));
    if (SB && bandMat) g.add(mesh(new THREE.ExtrudeGeometry(outline(skirtY - 0.001, skirtY + SB.h), { depth: W + 0.01, bevelEnabled: false }).translate(0, 0, -(W + 0.01) / 2), bandMat));
  };
  panel(rearAxle + clearRear, frontAxle - clear, true, true);
  if (!c.cabRear) panel(xa, rearAxle - clearRear, false, true);
  if (!c.cabFront) panel(frontAxle + clear, xb, true, false);
}

/** The doors on both sides, down to the low-floor skirt's bottom or the top of its grey band. */
function addDoors(k: DesiroCar): void {
  const { g, L, onSide, frameMat, glass } = k;
  const W = consist.dim.width;
  const DR = L.door;
  const doorMat = mat(L.doorColor ?? L.black, { roughness: 0.45, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const stripMat = mat(0xf2f2f0, { roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
  const d0 = aboveRail(L.skirt) + (L.skirtBand?.h ?? 0);
  const top = aboveRail(DR.top);
  for (const x of k.doors) {
    for (const side of [-1, 1]) {
      if (L.outlinedDoors) {
        // in the body's colours, which run on across it: just a white outline
        const t = 0.04;
        for (const e of [-1, 1]) g.add(box(t, top - d0, 0.012, stripMat, x + (e * (DR.w - t)) / 2, (d0 + top) / 2, side * (W / 2 + 0.012)));
        g.add(box(DR.w, t, 0.012, stripMat, x, top - t / 2, side * (W / 2 + 0.012)));
      } else if (L.doorBorder) {
        // a black border 5 cm round the door, like the side windows', its top level with theirs
        const h = aboveRail(L.win[1]) - d0 - 0.05;
        const cy = d0 + 0.05 + h / 2;
        // both clear of the bands' faces at W/2 + 0.009; the door ahead of its border, behind its glass
        const doorFace = mat(L.doorColor ?? L.black, { roughness: 0.45, polygonOffset: true, polygonOffsetFactor: -3.5, polygonOffsetUnits: -3.5 });
        for (const [ww, hh, m0, dz] of [[DR.w + 0.1, h + 0.1, frameMat, 0.014], [DR.w, h, doorFace, 0.018]] as const) {
          onSide(new THREE.ShapeGeometry(roundedRect(ww, hh, 0.1) as THREE.Shape, 6), m0, x, cy, side, dz);
        }
      } else g.add(box(DR.w, top - d0, 0.012, doorMat, x, (d0 + top) / 2, side * (W / 2 + 0.008)));
      // a pair of leaves: white strips down their meeting edges, a window in each
      if (!L.singleLeaf) for (const e of [-1, 1]) g.add(box(0.03, top - d0 - 0.1, 0.016, stripMat, x + e * 0.05, (d0 + top) / 2, side * (W / 2 + 0.012)));
      const [p0, p1] = DR.pane.map(aboveRail);
      for (const e of L.singleLeaf ? [0] : [-1, 1]) {
        // outlined doors: the window in a black surround, like the side windows
        if (L.outlinedDoors) {
          const fg = new THREE.ShapeGeometry(roundedRect(DR.paneW + 0.1, p1 - p0 + 0.1, 0.1) as THREE.Shape, 6);
          if (side < 0) fg.rotateY(Math.PI);
          g.add(mesh(fg, frameMat, x + e * DR.paneX, (p0 + p1) / 2, side * (W / 2 + 0.016)));
        }
        const geo = new THREE.ShapeGeometry(roundedRect(DR.paneW, p1 - p0, 0.08) as THREE.Shape, 6);
        if (side < 0) geo.rotateY(Math.PI);
        g.add(mesh(geo, glass, x + e * DR.paneX, (p0 + p1) / 2, side * (W / 2 + 0.022)));
      }
    }
  }
}

/**
 * A row of windows from a to b, heights h0 to h1 above the rails, on both sides: as many of about
 * w as fit, pillar apart. Returns each pane's extent along the car.
 */
function addWindowRow(k: DesiroCar, a: number, b: number, h0: number, h1: number, w: number, pillar: number): [number, number][] {
  const span = b - a;
  if (span < 0.6) return [];
  const n = Math.max(1, Math.round((span + pillar) / (w + pillar)));
  const ww = (span - (n - 1) * pillar) / n;
  const out: [number, number][] = [];
  const [y0, y1] = [aboveRail(h0), aboveRail(h1)];
  const pane = (x0: number, x1: number, pad: number, m0: THREE.Material, dz: number) => {
    for (const side of [-1, 1]) {
      k.onSide(new THREE.ShapeGeometry(roundedRect(x1 - x0 + 2 * pad, y1 - y0 + 2 * pad, 0.1) as THREE.Shape, 6), m0, (x0 + x1) / 2, (y0 + y1) / 2, side, dz);
    }
  };
  // One black surround round the whole row (the pillars black too), the panes in it; both well
  // clear of the side bands, whose front is ~1 cm out, else they flicker through
  pane(a, b, WIN_SURROUND, k.frameMat, WIN_OUT);
  for (let i = 0; i < n; i++) {
    const cx = a + ww / 2 + i * (ww + pillar);
    out.push([cx - ww / 2, cx + ww / 2]);
    pane(cx - ww / 2, cx + ww / 2, 0, k.glass, WIN_OUT + 0.006);
  }
  return out;
}

/**
 * The side windows: a row towards each end (from the body's end, or at a cab from behind its side
 * window or driver's door), and between the doors one long black strip with its windows inside it.
 * Returns the end rows' panes.
 */
function addWindows(k: DesiroCar): [[number, number][], [number, number][]] {
  const { c, L, xa, xb, doors } = k;
  const dHalf = L.door.w / 2;
  const row = (a: number, b: number) => addWindowRow(k, a, b, L.win[0], L.win[1], L.winW, L.pillar);
  const cabClear = L.cabDoor ? 2.545 : L.driverWin.x[1] + 1.2;
  const endA = c.cabRear ? -c.len / 2 + cabClear : xa + L.endGap;
  const endB = c.cabFront ? c.len / 2 - cabClear : xb - L.endGap;
  // At a cab, if no full window fits before the door, a smaller one with tighter gaps.
  // cabEnd: where the driver's window ends; e: +1 for the front cab, −1 the rear
  const cabRow = (cabEnd: number, doorEdge: number, e: number) => {
    const a = doorEdge + 0.4 * e;
    const b = cabEnd - 0.7 * e;
    return row(Math.min(a, b), Math.max(a, b));
  };
  let outerA = row(endA, doors[0] - dHalf - L.doorGap);
  if (!outerA.length && c.cabRear) outerA = cabRow(-c.len / 2 + L.driverWin.x[1], doors[0] - dHalf, -1);
  const lastDoor = doors[doors.length - 1];
  let outerB = row(lastDoor + dHalf + L.doorGap, endB);
  if (!outerB.length && c.cabFront) outerB = cabRow(c.len / 2 - L.driverWin.x[1], lastDoor + dHalf, 1);
  if (doors.length > 1) {
    const s0 = doors[0] + dHalf + L.stripGap;
    const s1 = lastDoor - dHalf - L.stripGap;
    const [y0, y1] = L.strip.map(aboveRail);
    for (const side of [-1, 1]) {
      k.onSide(new THREE.ShapeGeometry(roundedRect(s1 - s0, y1 - y0, 0.1) as THREE.Shape, 6), k.frameMat, (s0 + s1) / 2, (y0 + y1) / 2, side, WIN_OUT);
    }
    addWindowRow(k, s0 + 0.08, s1 - 0.08, L.strip[0] + 0.08, L.strip[1] - 0.08, L.winW, 0.2);
  }
  return [outerA, outerB];
}

/** A double-decker's upper deck's window strip on the roof's curve: a black band with the panes in it. */
function addUpperDeckStrip(k: DesiroCar, strip: number[]): void {
  const { g, doors } = k;
  const D = consist.dim;
  const W = D.width;
  const [h0, h1] = strip.map(aboveRail);
  const lastDoor = doors[doors.length - 1];
  const onArch = (x0: number, x1: number, lo: number, hi: number, out: number, m0: THREE.Material) => {
    const NH = 8;
    for (const side of [-1, 1]) {
      const pos: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i <= NH; i++) {
        const h = Math.min(lo + ((hi - lo) * i) / NH, D.eaves + D.roofRise - 0.01);
        const kh = Math.max(0, (h - D.eaves) / D.roofRise);
        const z = (Math.sqrt(1 - kh * kh) * W) / 2;
        // outward normal of the (elliptical) arch there
        const nz = z / (W / 2) ** 2;
        const ny = (h - D.eaves) / D.roofRise ** 2;
        const nl = Math.hypot(nz, ny) || 1;
        for (const x of [x0, x1]) pos.push(x, h + (ny / nl) * out, side * (z + (nz / nl) * out));
        if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
      }
      g.add(meshFrom(pos, idx, m0));
    }
  };
  const sideMat = (m0: THREE.MeshStandardMaterial) => new THREE.MeshStandardMaterial({ color: m0.color, roughness: m0.roughness, metalness: m0.metalness, side: THREE.DoubleSide });
  onArch(doors[0], lastDoor, h0 - 0.05, h1 + 0.05, 0.008, sideMat(k.frameMat));
  const span = lastDoor - doors[0] - 0.2;
  const n = Math.max(1, Math.round((span + 0.2) / 1.8));
  const ww = (span - (n - 1) * 0.2) / n;
  for (let i = 0; i < n; i++) {
    const x0 = doors[0] + 0.1 + i * (ww + 0.2);
    onArch(x0, x0 + ww, h0, h1, 0.014, sideMat(k.glass));
  }
}

/**
 * Lettering (dark grey) centred between the doors above the strip, or with one door below the
 * windows on its longer side; the logo (red) above the end rows' outermost windows.
 */
function addLettering(k: DesiroCar, outerA: [number, number][], outerB: [number, number][]): void {
  const { L, doors } = k;
  const dHalf = L.door.w / 2;
  const lastDoor = doors[doors.length - 1];
  if (doors.length > 1) {
    // as wide as the stretch between the doors allows, not just the strip's windows
    const t0 = doors[0] + dHalf + 0.25;
    const t1 = lastDoor - dHalf - 0.25;
    // above the strip and clear of the red band; on a double-decker centred in the white below
    // the upper deck's windows
    const below = Math.max(aboveRail(L.strip[1]), aboveRail(L.redTop));
    const letterBottom = L.upperStrip ? (below + aboveRail(L.upperStrip[0])) / 2 - L.letterCap / 2 : below + L.letterGap;
    placeLetters(k, stock.lettering, L.lettering, L.letterCap, (t0 + t1) / 2, letterBottom, t1 - t0);
  } else {
    const row = outerB.length >= outerA.length ? outerB : outerA;
    if (row.length) {
      const a = row[0][0];
      const b = row[row.length - 1][1];
      const cap = Math.min(L.letterCap, 0.3);
      placeLetters(k, stock.lettering, L.lettering, cap, (a + b) / 2, aboveRail(L.win[0]) - 0.15 - cap, b - a);
    }
  }
  // (on an arched roof, centred round the curve in the body's colour between the end windows'
  // surround and the grey: as much of it, measured along the body's section, above as below)
  const LOGO_CAP = 0.24;
  const logoBottom = L.archedRoof ? centredRoundSide(aboveRail(L.win[1]) + WIN_SURROUND, RAIL_TOP + ALLEGRA_GREY_FROM, LOGO_CAP) : aboveRail(L.win[1]) + 0.12;
  const ends = [outerA[0], outerB[outerB.length - 1]].filter(Boolean);
  for (const [a, b] of ends) placeLetters(k, stock.emblem, L.logo, LOGO_CAP, (a + b) / 2, logoBottom, b - a);
}

/** Text on both sides, centred on cx, its lowest point at height `bottom`. */
function placeLetters(k: DesiroCar, text: string, color: number, cap: number, cx: number, bottom: number, maxWidth: number): void {
  const geo = letterGeometry(letterFont(), text, { capHeight: cap, depth: 0.004, tracking: 0.1, maxWidth });
  if (!geo) return;
  // the lowest point, not the baseline: the font's J dips below it
  geo.computeBoundingBox();
  geo.translate(0, -Math.min(0, geo.boundingBox!.min.y), 0);
  // in front of the bands and the windows' surrounds, so it never flickers against them
  const out = WIN_OUT + 0.012;
  addSideLetters(k.g, k.L.archedRoof ? onRoofCurve(geo, bottom, out) : geo, mat(color, { roughness: 0.5 }), cx, bottom, consist.dim.width / 2 + out);
}

/** The distance round the body's section (up the upright side, then round the arched roof) from height h0 up to h1. */
function roundSide(h0: number, h1: number): number {
  const D = consist.dim;
  const hw = D.width / 2;
  const n = 200;
  const at = (h: number) => (h <= D.eaves ? [hw, h] : [hw * Math.sqrt(Math.max(0, 1 - ((h - D.eaves) / D.roofRise) ** 2)), h]);
  let s = 0;
  for (let i = 1; i <= n; i++) {
    const [a, b] = [at(h0 + ((h1 - h0) * (i - 1)) / n), at(h0 + ((h1 - h0) * i) / n)];
    s += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return s;
}

/** The bottom of something `tall` high between heights h0 and h1 with as much of the section's distance round above it as below. */
function centredRoundSide(h0: number, h1: number, tall: number): number {
  let [lo, hi] = [h0, h1 - tall];
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (roundSide(h0, mid) < roundSide(mid + tall, h1)) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Lettering standing `bottom` up, moved onto the arched roof where it reaches above the eaves:
 * each point (finely divided, so the faces follow the curve) the same distance out from the arch
 * along its normal as from the flat side (out, plus its depth), still relative to the flat side.
 */
function onRoofCurve(flat: THREE.BufferGeometry, bottom: number, out: number): THREE.BufferGeometry {
  const D = consist.dim;
  const geo = new TessellateModifier(0.02, 8).modify(flat);
  flat.dispose();
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  const [hw, rise] = [D.width / 2, D.roofRise];
  for (let i = 0; i < p.count; i++) {
    const h = bottom + p.getY(i);
    if (h <= D.eaves) continue;
    const k = Math.min((h - D.eaves) / rise, 1);
    const z = hw * Math.sqrt(1 - k * k);
    // (the arch's outward normal there; on the arch, with no surrounds to clear, close to it)
    const [nz, ny] = [z / hw ** 2, (h - D.eaves) / rise ** 2];
    const nl = Math.hypot(nz, ny);
    const off = ARCH_LETTER_OUT + p.getZ(i);
    p.setY(i, h + (ny / nl) * off - bottom);
    p.setZ(i, z + (nz / nl) * off - (hw + out));
  }
  geo.computeVertexNormals();
  return geo;
}

/** Pantographs 1 m in from the flat roof's end: at a gangway the body's end, at a cab behind its raised roof. */
function addPantographs(k: DesiroCar): void {
  const { c, g, L, xa, xb, flatTop } = k;
  const roofA = xa + (c.cabRear ? L.hump : 0);
  const roofB = xb - (c.cabFront ? L.hump : 0);
  // Arched roof: the plate down in its well, its top flush with the well's floor, in the roof's
  // grey; a double-decker railcar's roof is the deck's arch all along: stand on that
  const panRoof = L.archedRoof ? RAIL_TOP + ALLEGRA_GREY_FROM + 0.01 - 0.08 : L.deck && c.cabFront && c.cabRear ? undefined : flatTop;
  const plateColor = L.archedRoof ? L.roof : undefined;
  // arched roof: 20 cm further in, so the folded head (20 cm past its base) lies in the cross-bar's well
  const panIn = 1.0 + (L.archedRoof ? 0.2 : 0);
  if (c.pantoFront) addUnitPantograph(g, roofB - panIn, -1, c.pantoFront === 'raised', panRoof, plateColor);
  if (c.pantoRear) addUnitPantograph(g, roofA + panIn, 1, c.pantoRear === 'raised', panRoof, plateColor);
}

/**
 * A Desiro ML car's doors and running gear, laid out so no door stands over a wheel or skirt end:
 * two doors, moved in if a bogie needs the room; else one in the middle; else a single axle each
 * side. Insets are a bogie's or axle's centre in from the car's end (a cab's face, or the gangway end).
 */
export function desiroLayout(c: CarEnds): { doors: number[]; insetFront: number; insetRear: number; single: boolean } {
  const L = consist.desiro!;
  const half = c.len / 2;
  const dw = L.door.w / 2;
  const reach = L.wheelbase / 2 + UNIT_WHEEL_R; // bogie centre to its outer wheels' edge
  const base = (cab: boolean) => (cab ? consist.endBogie : L.bogieIn);
  // Least inset: the bogie (its frame reaching 0.45 m past the axles) kept 0.3 m inside
  // the body's end (a cab's face, or short of the gangway)
  const frame = L.wheelbase / 2 + 0.45;
  const minIn = (cab: boolean) => frame + 0.3 + (cab ? 0 : consist.dim.jointGap / 2);
  // Bogie centre to the nearest door's edge: the low-floor skirt's diagonal end (which
  // starts DESIRO_SKIRT_CLEAR beyond the wheels) must finish before the door
  const toDoor = reach + DESIRO_SKIRT_CLEAR + (consist.dim.bodyBottom - (RAIL_TOP + L.skirt)) * SKIRT.lean;
  // Furthest out each door may stand, with a bogie at its least inset beyond it
  const maxFront = half - minIn(c.cabFront) - toDoor - dw;
  const maxRear = half - minIn(c.cabRear) - toDoor - dw;
  const insets = (front: number, rear: number) => ({
    insetFront: Math.min(base(c.cabFront), half - (front + dw) - toDoor),
    insetRear: Math.min(base(c.cabRear), half - (-rear + dw) - toDoor),
  });
  // Two doors where a middle car has them, moved in (down to minDoorPitch apart) if a bogie needs the room
  const body = consist.carriageLen - consist.dim.jointGap;
  const inset = L.doorInset * body;
  const ra = -half + (c.cabRear ? consist.cabExtra : 0) + consist.dim.jointGap / 2;
  const rb = half - (c.cabFront ? consist.cabExtra : 0) - consist.dim.jointGap / 2;
  const d0 = Math.max(ra + inset, -maxRear);
  const d1 = Math.min(rb - inset, maxFront);
  if (d1 - d0 >= L.minDoorPitch) return { doors: [d0, d1], ...insets(d1, d0), single: false };
  // One door in the middle, bogies between it and the ends where they fit
  const d = (ra + rb) / 2;
  if (d <= maxFront && -d <= maxRear) return { doors: [d], ...insets(d, d), single: false };
  // Else a single axle each side, halfway between the door and the body's end
  const endF = half - (c.cabFront ? 0 : consist.dim.jointGap / 2);
  const endR = half - (c.cabRear ? 0 : consist.dim.jointGap / 2);
  return { doors: [d], insetFront: half - (d + dw + endF) / 2, insetRear: half - (-d + dw + endR) / 2, single: true };
}

/** The black band along the bottom of the front. */
export function desiroBlackBand(c: NoseCtx): void {
  const { bb, tAtY, patch } = c;
  const L = consist.desiro!;
  if (RAIL_TOP + L.blackTop - bb > 0.005) patch(() => 0, (u) => tAtY(u, RAIL_TOP + L.blackTop), -1, 1, 0.009, mat(L.black, { roughness: 0.5 }));
}
export function desiroLogo(c: NoseCtx): void {
  noseEmblem(c, RAIL_TOP + consist.desiro!.lamps, 0.01, 0.45);
}
export function desiroCouplerY(): number {
  return RAIL_TOP + consist.desiro!.coupler;
}
export const desiroPane = () => mat(0x1f262d, { roughness: 0.15, metalness: 0.3, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
