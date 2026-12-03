import * as THREE from 'three';
import { letterFont, letterGeometry } from '../../wallLetters';
import { box, mat, mesh } from '../../util';
import { RAIL_TOP } from '../../railway';
import { stock } from '../../stock';
import type { Car, CoachCar, CoachLivery, CoachType } from '../types';
import { consist } from '../consist';
import { addSnowplough, archRound, BODY_BOTTOM, BUFFER_REACH, CARRIAGE_HOOK_REACH, COUPLING_Y, curveRoofEnd, lampMaterial, REAR_BUFFER_REACH, roundedRect, SKIRT, TRAIN_WIDTH } from '../kit/parts';
import { addSideLetters } from '../kit/lettering';
import { addRoundBuffers, type SideBuffer } from '../kit/buffers';
import { addWheels } from '../kit/wheels';
import { CARRIAGE_DOOR_W, CARRIAGE_WHEEL_R, endSlant, CARRIAGE_EAVES, GANGWAY, gangwayShape, doorCentre, carriageAxles } from '../kit/carriage';
import { buildCabNose, CAB_NOSE_LEN, noseCurve } from '../kit/cabNose';
import { COACH_FLOOR, DB_COACHES, RJ_STRIPE_H, RJ_STRIPE_Y, RJ_WINDOW_MARGIN } from '../liveries';

const BODY_W = TRAIN_WIDTH - 0.082;
/** The roof's top (eaves + ROOF_RISE) lines up with the locomotive's cab roof. */
const ROOF_RISE = 0.574;
/** The EC / Railjet plug doors' bottom edge, well below the wheels' tops. */
const SKIRT_DOOR_BOTTOM = RAIL_TOP + 0.7;
const LETTER_CAP = 0.328;

/** One carriage being built: its livery, length, cab and shared materials. */
interface CarriageBuild {
  g: THREE.Group;
  livery: CoachLivery;
  L: number;
  /** A driving trailer, its cab nose at the rear (−x). */
  cab: boolean;
  /** Where the ordinary body starts behind the cab nose (−L/2 without one). */
  cabStart: number;
  /** Where the body's sides and underframe start: at a cab, where the nose's rounded corners meet the sides. */
  sidesFrom: number;
  m: CarriageMaterials;
}
type CarriageMaterials = ReturnType<typeof carriageMaterials>;

function carriageMaterials(livery: CoachLivery) {
  return {
    lower: mat(livery.lower, { roughness: 0.45 }),
    band: mat(livery.band, { roughness: 0.5 }),
    line: mat(livery.red, { roughness: 0.5 }),
    // Depth-biased a step further than the Railjet's black window surround, so it draws over it
    glass: mat(livery.glass, { roughness: 0.15, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    seam: mat(0x15243d),
    steelStep: mat(0x6d7378, { metalness: 0.6, roughness: 0.45 }),
    under: mat(livery.under),
  };
}

/**
 * A coach: classic DB, EC or Railjet, as its livery describes. As a (Railjet) driving
 * trailer (Steuerwagen) its rear end (−x) is a driving cab with a rounded nose like the
 * locomotive's, and its rear door moves to just inside the rear bogie (left out if there's no room).
 */
function makeCarriage({ offset, drivingTrailer: cab }: CoachCar): Car {
  const livery = consist.type.coaches?.livery ?? DB_COACHES;
  const L = consist.carriageLen;
  const cabStart = -L / 2 + (cab ? CAB_NOSE_LEN : 0);
  const c: CarriageBuild = { g: new THREE.Group(), livery, L, cab, cabStart, sidesFrom: cab ? cabStart + ROOF_RISE : -L / 2, m: carriageMaterials(livery) };
  carriageUnderframe(c);
  const { buffers, rearBuffers } = carriageBuffers(c, offset);
  carriageSkirts(c);
  equipmentBoxes(c);
  const roofs = carriageBody(c);
  const { rearDoorX, windowsFrom } = carriageDoorLayout(c);
  const doorX = consist.carriageDoorX;
  for (const x of rearDoorX === null ? [doorX] : [rearDoorX, doorX]) {
    for (const side of [-1, 1]) {
      if (livery.stepWells) stepWellDoor(c, x, side);
      else plugDoor(c, x, side);
    }
  }
  for (const dir of cab ? [1] : [1, -1]) addCarriageEnd(c, dir, dir < 0 && offset === consist.lastCarriage);
  const windows = carriageWindows(c, windowsFrom);
  // The cab's side window stops short of whatever comes next: the inner door, or the
  // first passenger window (with the usual gap between windows)
  const nextThing = rearDoorX !== null ? rearDoorX - CARRIAGE_DOOR_W / 2 : windowsFrom + RJ_WINDOW_MARGIN;
  const cabWindowLen = cab ? driverCab(c, roofs, nextThing - livery.windows.gap) : undefined;
  carriageLettering(c, windows);

  // Two bogies, or a single axle at each end on a short coach
  const axles = carriageAxles(L);
  const pivot = axles.xs.length === 4 ? (axles.xs[0] + axles.xs[1]) / 2 : axles.xs[0]; // bogie centre, or the axle
  const running = addWheels(c.g, axles.xs, false, undefined, CARRIAGE_WHEEL_R);
  running.wheels.push(...carriageRunningGear(c.g, axles.xs));
  return { obj: c.g, offset, ...running, buffers, rearBuffers, pivot, cabWindowLen };
}

/** The runs of the body from x0 to its front end, broken at the step wells below the doors if it has them. */
function runsBetweenStepWells(livery: CoachLivery, x0: number, L: number): [number, number][] {
  const wells = livery.stepWells ? [-consist.carriageDoorX, consist.carriageDoorX] : [];
  const edges = [x0, ...wells.flatMap((x) => [x - CARRIAGE_DOOR_W / 2, x + CARRIAGE_DOOR_W / 2]), L / 2];
  const runs: [number, number][] = [];
  for (let k = 0; k < edges.length; k += 2) if (edges[k + 1] - edges[k] > 0.01) runs.push([edges[k], edges[k + 1]]);
  return runs;
}

/** The underframe, with a narrower spine behind any step wells so they show. */
function carriageUnderframe({ g, livery, L, sidesFrom, m }: CarriageBuild): void {
  const uW = BODY_W - 0.12; // hidden behind the body sides, which come down to the wheel arches
  for (const [a, b] of runsBetweenStepWells(livery, sidesFrom, L)) g.add(box(b - a, 0.328, uW, m.under, (a + b) / 2, 1.558, 0));
  if (livery.stepWells) for (const x of [-consist.carriageDoorX, consist.carriageDoorX]) g.add(box(CARRIAGE_DOOR_W, 0.328, BODY_W - 0.7, m.under, x, 1.558, 0));
}

/** Where on the cab nose's side profile (t) it reaches height y. */
function cabNoseT(xEnd: number, cabStart: number, y: number): number {
  const c = noseCurve(xEnd, cabStart, BODY_BOTTOM, CARRIAGE_EAVES);
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2;
    if (c.getPoint(mid).y < y) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Buffer beams with round buffers and a draw hook at each end; at a cab end, a snowplough. */
function carriageBuffers({ g, livery, L, cab, cabStart, m }: CarriageBuild, offset: number): { buffers?: SideBuffer[]; rearBuffers?: SideBuffer[] } {
  // At a cab end there's no buffer beam: the buffers and hook mount straight onto the
  // foot of the nose (which leans back, so at buffer height it's this far in)
  const noseX = cab ? noseCurve(-L / 2, cabStart, BODY_BOTTOM, CARRIAGE_EAVES).getPoint(cabNoseT(-L / 2, cabStart, COUPLING_Y)).x : 0;
  /** How far in from the end the (rounded) nose is at buffer height, at z across. */
  const noseInAt = (z: number) => noseX + L / 2 + ROOF_RISE * archRound(z / (BODY_W / 2)) + 0.02;
  if (cab) addSnowplough(g, -L / 2, -1, BODY_BOTTOM - 0.05, BODY_W - 0.5, mat(0x2a2e31, { roughness: 0.8 }));
  const out: { buffers?: SideBuffer[]; rearBuffers?: SideBuffer[] } = {};
  for (const dir of [1, -1]) {
    const endX = dir * (L / 2);
    const cabEnd = cab && dir < 0;
    // A touch wider than the body and 6 mm proud of its end, so their faces don't fight
    if (!cabEnd) g.add(box(0.164, 0.533, TRAIN_WIDTH + 0.02, m.under, endX - dir * 0.076, 1.558, 0));
    const innerEnd = dir > 0 ? offset !== consist.carriageOffsets[0] : offset !== consist.lastCarriage;
    if (!(livery.shortCoupled && innerEnd)) {
      const ends = addRoundBuffers(g, dir, (z) => endX - dir * (cabEnd ? noseInAt(z) : 0), endX + dir * (dir > 0 ? BUFFER_REACH : REAR_BUFFER_REACH), m.under);
      out[dir > 0 ? 'buffers' : 'rearBuffers'] = ends;
    }
    const noseIn = cabEnd ? noseInAt(0) : 0;
    const hookLen = CARRIAGE_HOOK_REACH + noseIn;
    g.add(box(hookLen, 0.123, 0.164, m.under, endX + noseIn + dir * hookLen / 2, COUPLING_Y, 0)); // draw hook
  }
  return out;
}

/**
 * Skirt panels along both sides, if the livery has them: one between the bogies and one at
 * each end taking in the plug door; diagonal where a panel meets the wheels, square at the ends.
 */
function carriageSkirts({ g, livery, L, cab }: CarriageBuild): void {
  if (livery.skirt === undefined) return;
  const axles = carriageAxles(L).xs;
  const innerEdge = Math.min(...axles.filter((x) => x > 0)) - CARRIAGE_WHEEL_R - 0.12;
  const top = SKIRT.top;
  const bottom = SKIRT.bottom;
  const skirtMat = mat(livery.skirt, { roughness: 0.5, side: THREE.DoubleSide });
  const slant = (top - bottom) * SKIRT.lean; // how far a diagonal end slants in at the bottom
  /** A skirt from x0 to x1, its ends next to wheels diagonal, others square. */
  const skirt = (x0: number, x1: number, diagLeft: boolean, diagRight: boolean, bot = bottom) => {
    const sl = slant * ((top - bot) / (top - bottom)); // keep the same angle at any height
    const shape = new THREE.Shape([
      new THREE.Vector2(x0, top),
      new THREE.Vector2(x1, top),
      new THREE.Vector2(x1 - (diagRight ? sl : 0), bot),
      new THREE.Vector2(x0 + (diagLeft ? sl : 0), bot),
    ]);
    // One piece across the coach, flush with both sides: closed at its ends and along the
    // bottom. Neither casting nor receiving shadows, or the body's shadow falling across it at
    // a grazing angle shows as stripes (shadow acne)
    const m = mesh(new THREE.ExtrudeGeometry(shape, { depth: BODY_W - 0.004, bevelEnabled: false }).translate(0, 0, -(BODY_W / 2 - 0.002)), skirtMat);
    m.castShadow = false;
    m.receiveShadow = false;
    g.add(m);
  };
  // Between the bogies only if it's at least 2 m long
  if (livery.midSkirt && 2 * innerEdge >= 2) skirt(-innerEdge, innerEdge, true, true);
  const endX = L / 2 - 0.05;
  // The end panel takes in the doorway: square at the coach end, its bottom edge starting
  // at the door's inner edge and the diagonal leaning out from there towards the wheels
  const panelStart = consist.carriageDoorX - CARRIAGE_DOOR_W / 2 - endSlant();
  skirt(panelStart, endX, true, false, SKIRT.endBottom);
  if (!cab) skirt(-endX, -panelStart, false, true, SKIRT.endBottom);
}

/** Equipment boxes between the bogies, sized to the space (none if it's too short). */
function equipmentBoxes({ g, L, m }: CarriageBuild): void {
  const { innermost } = carriageAxles(L);
  const boxSpace = innermost - CARRIAGE_WHEEL_R - 0.15; // centre to the inner wheels' edge, less a margin
  const boxLen = Math.min(1.435, boxSpace - 0.1);
  if (boxLen > 0.4) for (const x of [-boxSpace / 2 - 0.05, boxSpace / 2 + 0.05]) g.add(box(boxLen, 0.328, 1.845, m.under, x, 1.23, 0));
}

/**
 * The body's sides in the livery's bands, coming down below the floor to the wheel
 * arches (BODY_BOTTOM), and its curved roof. Returns the roof and any roof stripe.
 */
function carriageBody({ g, livery, L, sidesFrom, m }: CarriageBuild): THREE.Mesh[] {
  const [bandBottom, bandTop] = livery.windowBand;
  g.add(box(L, bandBottom - COACH_FLOOR, BODY_W, m.lower, 0, (COACH_FLOOR + bandBottom) / 2, 0));
  g.add(box(L, bandTop - bandBottom, BODY_W, m.band, 0, (bandBottom + bandTop) / 2, 0));
  if (bandTop < CARRIAGE_EAVES) g.add(box(L, CARRIAGE_EAVES - bandTop, BODY_W, m.lower, 0, (bandTop + CARRIAGE_EAVES) / 2, 0));
  const bands = livery.bands;
  if (bands) {
    // The stripe sits just behind the black window surround, so it shows below and beyond it
    g.add(box(L + 0.005, RJ_STRIPE_H, BODY_W + 0.003, mat(bands.stripe, { roughness: 0.45 }), 0, RJ_STRIPE_Y, 0));
    const greyTop = RJ_STRIPE_Y - RJ_STRIPE_H / 2;
    g.add(box(L + 0.01, greyTop - BODY_BOTTOM, BODY_W + 0.01, mat(bands.below, { roughness: 0.5 }), 0, (BODY_BOTTOM + greyTop) / 2, 0));
  }
  const lowerMat = mat(livery.bodyLower, { roughness: 0.5 });
  for (const [a, b] of runsBetweenStepWells(livery, sidesFrom, L)) {
    g.add(box(b - a, COACH_FLOOR - BODY_BOTTOM + 0.01, BODY_W, lowerMat, (a + b) / 2, (COACH_FLOOR + BODY_BOTTOM - 0.01) / 2, 0));
  }
  g.add(box(L + 0.021, livery.line.h, BODY_W + 0.021, m.line, 0, livery.line.y, 0));

  // A flattened half-cylinder exactly as wide and long as the body
  const roofGeo = new THREE.CylinderGeometry(BODY_W / 2, BODY_W / 2, L, 24, 1, false, 0, Math.PI)
    .rotateZ(Math.PI / 2)
    .scale(1, ROOF_RISE / (BODY_W / 2), 1);
  const roof = mesh(roofGeo, mat(livery.roof, { roughness: 0.6 }), 0, CARRIAGE_EAVES, 0);
  g.add(roof);
  if (!bands) return [roof];
  const u = (BODY_W / 2 - 0.28) / (BODY_W / 2);
  const th0 = Math.acos(u);
  const r = BODY_W / 2 + 0.004;
  const geo = new THREE.CylinderGeometry(r, r, L, 24, 1, true, th0, Math.PI - 2 * th0)
    .rotateZ(Math.PI / 2)
    .scale(1, (ROOF_RISE + 0.004) / r, 1);
  const roofStripe = mesh(geo, new THREE.MeshStandardMaterial({ color: bands.roofStripe, roughness: 0.7, side: THREE.DoubleSide }), 0, CARRIAGE_EAVES, 0);
  roofStripe.castShadow = false;
  g.add(roofStripe);
  return [roof, roofStripe];
}

/**
 * Where the rear door goes (null: none) and where the passenger windows start. On a
 * driving trailer the rear door sits just inside the rear bogie, if there's room for it
 * and at least one window between it and the front door.
 */
function carriageDoorLayout({ livery, L, cab, cabStart }: CarriageBuild): { rearDoorX: number | null; windowsFrom: number } {
  const doorX = consist.carriageDoorX;
  const doorW = CARRIAGE_DOOR_W;
  const gap = livery.windows.gap;
  if (!cab) return { rearDoorX: -doorX, windowsFrom: -(doorX - doorW / 2 - gap) };
  const { innermost: inner } = carriageAxles(L);
  // Its outer edge in line with the bottom of the middle skirt panel's diagonal
  const midSlant = (SKIRT.top - SKIRT.bottom) * SKIRT.lean;
  const innerEdgeX = inner - CARRIAGE_WHEEL_R - 0.12; // where the middle panel's top starts
  const xd = -(innerEdgeX - midSlant) + doorW / 2;
  const from = xd + doorW / 2 + gap;
  // Only if the middle skirt panel exists (at least 2 m between the bogies' inner
  // wheels) and there's room for a window between the doors
  const hasMiddleSkirt = 2 * innerEdgeX >= 2;
  if (hasMiddleSkirt && doorX - doorW / 2 - gap - from >= 1.0) return { rearDoorX: xd, windowsFrom: from };
  return { rearDoorX: null, windowsFrom: cabStart + 0.5 + gap };
}

/** A window pane with rounded corners on one side of the body, `out` proud of it. */
function sidePane(glass: THREE.Material, w: number, h: number, x: number, y: number, side: number, out: number): THREE.Mesh {
  const geo = new THREE.ShapeGeometry(roundedRect(w, h, Math.min(0.14, w / 4, h / 4)) as THREE.Shape, 6);
  if (side < 0) geo.rotateY(Math.PI); // face outwards on the far side
  const m = mesh(geo, glass, x, y, side * (BODY_W / 2 + out));
  m.castShadow = false;
  return m;
}

/**
 * A flush plug door: an outline in the body side, so the bands carry on across it,
 * continuing below the floor as a panel, with a tall narrow window; no external steps.
 */
function plugDoor({ g, livery, m }: CarriageBuild, x: number, side: number): void {
  const doorW = CARRIAGE_DOOR_W;
  const doorTop = livery.windowBand[1];
  const doorBottom = SKIRT_DOOR_BOTTOM;
  const outline = mat(0x2a2d31);
  const zf = side * (BODY_W / 2 + 0.008);
  for (const dx of [-doorW / 2, doorW / 2]) g.add(box(0.03, doorTop - doorBottom, 0.012, outline, x + dx, (doorBottom + doorTop) / 2, zf));
  g.add(box(doorW, 0.03, 0.012, outline, x, doorTop, zf));
  g.add(box(doorW, 0.03, 0.012, outline, x, doorBottom, zf));
  const below = livery.doorSkirt !== undefined ? mat(livery.doorSkirt, { roughness: 0.5 }) : m.under;
  g.add(box(doorW - 0.03, BODY_BOTTOM - doorBottom, 0.02, below, x, (doorBottom + BODY_BOTTOM) / 2, side * (BODY_W / 2 + 0.002)));
  const dwH = 1.3;
  g.add(sidePane(m.glass, 0.29, dwH, x, doorTop - 0.32 - dwH / 2, side, 0.014));
}

/**
 * An outlined door with a tall narrow window, and below it a step well: side plates
 * continuing the body down, a dark recessed upper step, and a grated metal lower step.
 */
function stepWellDoor({ g, livery, m }: CarriageBuild, x: number, side: number): void {
  const doorW = CARRIAGE_DOOR_W;
  const floor = COACH_FLOOR;
  const sideZ = BODY_W / 2;
  const z = side * (sideZ + 0.012);
  for (const dx of [-doorW / 2, doorW / 2]) g.add(box(0.041, CARRIAGE_EAVES - floor - 0.164, 0.025, m.seam, x + dx, (floor + CARRIAGE_EAVES) / 2, z));
  g.add(box(doorW, 0.041, 0.025, m.seam, x, CARRIAGE_EAVES - 0.103, z));
  g.add(box(0.328, 0.861, 0.041, m.glass, x, livery.windowBand[0] + 0.574, side * (sideZ + 0.021)));
  const well = 0.26; // how far the well reaches in from the body side
  const wellZ = (d: number) => side * (sideZ - d); // d: distance in from the side
  const upperY = floor - 0.38;
  const lowerY = floor - 0.78;
  for (const dx of [-doorW / 2 + 0.015, doorW / 2 - 0.015]) {
    g.add(box(0.03, floor - lowerY + 0.05, well, m.lower, x + dx, (floor + lowerY - 0.05) / 2, wellZ(well / 2)));
  }
  const recess = mat(0x0d0f12, { roughness: 1 });
  g.add(box(doorW - 0.06, floor - upperY, 0.02, recess, x, (floor + upperY) / 2, wellZ(well - 0.01))); // back of the upper recess
  g.add(box(doorW - 0.06, 0.05, well, m.steelStep, x, upperY, wellZ(well / 2))); // upper tread
  g.add(box(doorW - 0.06, upperY - lowerY, 0.02, recess, x, (upperY + lowerY) / 2, wellZ(well - 0.01))); // riser
  // Lower step: a grating of thin slats in a frame
  g.add(box(doorW - 0.06, 0.04, 0.03, m.steelStep, x, lowerY, wellZ(0.015)));
  g.add(box(doorW - 0.06, 0.04, 0.03, m.steelStep, x, lowerY, wellZ(well - 0.015)));
  for (let k = 0; k < 6; k++) {
    const sx = x - (doorW - 0.12) / 2 + ((doorW - 0.12) * k) / 5;
    g.add(box(0.025, 0.035, well - 0.04, m.steelStep, sx, lowerY, wellZ(well / 2)));
  }
}

/**
 * One end of the carriage (dir ±1 along x), after a DB UIC-X coach: a rubber gangway
 * round an end door, tail lamps and a heating cable.
 */
function addCarriageEnd(
  { g, livery, L, m }: CarriageBuild,
  dir: number,
  /** Whether this end is the back of the train, with its red tail lamps lit. */
  tailOfTrain: boolean,
): void {
  const face = dir * (L / 2);
  const rubber = mat(0x141516, { roughness: 0.95 });
  const steel = mat(0x9aa0a6, { metalness: 0.6, roughness: 0.4 });

  // Lay a shape drawn in (across, up) onto the end wall, extruded outwards along dir
  const onEnd = (geo: THREE.BufferGeometry, y: number, out = 0) =>
    geo.rotateY(dir * (Math.PI / 2)).translate(face + dir * out, y, 0);

  // Gangway: a bevelled rubber roll framing the end door, GANGWAY.depth proud
  const bevel = 0.06;
  const surroundGeo = new THREE.ExtrudeGeometry(gangwayShape(), {
    depth: GANGWAY.depth - 2 * bevel,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: 0.05,
    bevelSegments: 3,
    curveSegments: 10,
  }).translate(0, 0, bevel); // back face on the end wall
  g.add(mesh(onEnd(surroundGeo, 0), rubber));
  // The end door fills the opening, set back behind the roll, with a window
  const openW = GANGWAY.w - 2 * GANGWAY.wall;
  const doorBottom = GANGWAY.bottom + 0.04;
  const doorTop = GANGWAY.top - GANGWAY.wall;
  const doorMat = mat(livery.endDoor, { roughness: 0.5 });
  g.add(mesh(onEnd(new THREE.BoxGeometry(openW, doorTop - doorBottom, 0.02), (doorBottom + doorTop) / 2, 0.01), doorMat));
  g.add(mesh(onEnd(new THREE.BoxGeometry(0.55, 0.7, 0.02), doorTop - 0.62, 0.02), m.glass));

  // Red tail lamps at the lower corners of the end
  const lampMat = lampMaterial('red', tailOfTrain);
  for (const z of [-(TRAIN_WIDTH / 2 - 0.3), TRAIN_WIDTH / 2 - 0.3]) {
    g.add(mesh(onEnd(new THREE.CylinderGeometry(0.1, 0.1, 0.07, 16).rotateX(Math.PI / 2), 0, 0.035), lampMat, 0, COACH_FLOOR + 0.35, z));
  }

  const beam = face; // the buffer beam's front is at the carriage end
  // Heating cable: its socket is on the buffer beam's front, beside the coupling,
  // and the cable hangs in a loop below the beam to a dummy socket further out
  const socketZ = -0.75;
  g.add(box(0.08, 0.16, 0.18, steel, beam + dir * 0.04, 1.42, socketZ));
  g.add(box(0.08, 0.16, 0.18, steel, beam + dir * 0.04, 1.42, socketZ - 0.22));
  const cable = new THREE.CatmullRomCurve3([
    new THREE.Vector3(beam + dir * 0.09, 1.36, socketZ),
    new THREE.Vector3(beam + dir * 0.12, 1.05, socketZ + 0.02),
    new THREE.Vector3(beam + dir * 0.13, 0.9, socketZ - 0.11),
    new THREE.Vector3(beam + dir * 0.12, 1.05, socketZ - 0.24),
    new THREE.Vector3(beam + dir * 0.09, 1.36, socketZ - 0.22),
  ]);
  g.add(mesh(new THREE.TubeGeometry(cable, 20, 0.045, 6), rubber));
}

/**
 * The passenger windows from `from` to the front door: as many as fit at the livery's
 * pitch, stretched to fill the span with the gaps kept the same; with Railjet bands, in a
 * black surround. Returns the windows' span and its middle.
 */
function carriageWindows({ g, livery, m }: CarriageBuild, from: number): { span: number; mid: number } {
  const { gap, pitch: nominal, h, y } = livery.windows;
  const to = consist.carriageDoorX - CARRIAGE_DOOR_W / 2 - gap;
  const span = to - from;
  const mid = (from + to) / 2;
  const n = Math.max(1, Math.round(span / nominal));
  const pitch = span / n;
  for (let i = 0; i < n; i++) {
    const x = from + pitch * (i + 0.5);
    for (const side of [-1, 1]) g.add(sidePane(m.glass, pitch - gap, h, x, y, side, livery.bands ? 0.035 : 0.012));
  }
  if (livery.bands) {
    // The surround: the same margin all round (above, below and beyond the end windows),
    // with corners rounded by the window radius plus that margin
    const margin = RJ_WINDOW_MARGIN;
    const paneR = Math.min(0.14, (pitch - gap) / 4, h / 4); // as in sidePane()
    const w = span - gap + 2 * margin;
    const sh = h + 2 * margin;
    // Depth-biased towards the camera, so it never fights the livery underneath (which
    // a small gap alone can't prevent far away, where depth precision is coarse)
    const black = mat(0x111214, { roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    for (const side of [-1, 1]) {
      const geo = new THREE.ShapeGeometry(roundedRect(w, sh, paneR + margin) as THREE.Shape, 8);
      if (side < 0) geo.rotateY(Math.PI);
      g.add(mesh(geo, black, mid, y, side * (BODY_W / 2 + 0.02))); // clear of the livery layers (≤ 5 mm)
    }
  }
  return { span, mid };
}

/**
 * The driving trailer's cab: the ordinary body (bands, stripes, roof) cut back to where
 * the nose begins, and the nose itself. Returns its side window's length.
 */
function driverCab({ g, livery, L, cabStart, sidesFrom, m }: CarriageBuild, roofs: THREE.Mesh[], windowEnd: number): number {
  for (const o of [...g.children]) {
    if (!(o instanceof THREE.Mesh)) continue;
    const geo = o.geometry as THREE.BufferGeometry;
    geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    const minX = bb.min.x + o.position.x;
    const maxX = bb.max.x + o.position.x;
    if (maxX - minX < 0.6 * L || bb.min.y + o.position.y < BODY_BOTTOM - 0.01 || minX > sidesFrom) continue;
    const k = (maxX - sidesFrom) / (maxX - minX);
    geo.translate(-maxX + o.position.x, 0, 0).scale(k, 1, 1).translate(maxX - o.position.x, 0, 0);
    // The roof's end follows the nose's rounded top edge: back to cabStart in the middle
    if (roofs.includes(o)) curveRoofEnd(geo, sidesFrom - o.position.x, -1, BODY_W / 2, ROOF_RISE, true);
  }
  return buildCabNose(g, { xEnd: -L / 2, cabStart, floor: BODY_BOTTOM, eaves: CARRIAGE_EAVES, roofRise: ROOF_RISE, bodyW: BODY_W, glass: m.glass, windowEnd, livery });
}

/** The lettering along both sides between the doors, in the same raised capitals as the station walls. */
function carriageLettering({ g, livery }: CarriageBuild, windows: { span: number; mid: number }): void {
  const letterMat = mat(livery.letters, { roughness: 0.5 });
  const geo = letterGeometry(letterFont(), stock.lettering, {
    capHeight: LETTER_CAP,
    depth: 0.004, // flat on the surface
    tracking: 0.12,
    maxWidth: windows.span + 2 * livery.windows.gap - 0.41, // between the doors
  });
  // Just outside the outermost livery layer (the Railjet's anthracite band, 5 mm proud)
  if (geo) addSideLetters(g, geo, letterMat, windows.mid, livery.letterY - LETTER_CAP / 2, BODY_W / 2 + 0.012);
}

/**
 * What joins a carriage's wheels to the body: bogie side frames and a bolster, or on a
 * two-axle coach an axle box and spring hanger above each wheel. They follow the track
 * as the wheels do (placeTrain), not turning with them.
 */
function carriageRunningGear(g: THREE.Group, xs: number[]): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const frameMat = mat(0x2a2d31, { roughness: 0.7 });
  const hubY = RAIL_TOP + CARRIAGE_WHEEL_R;
  const add = (o: THREE.Object3D, axleX: number, offZ: number) => {
    // radius Infinity: placeTrain's wheel spin leaves it unturned; offZ: distance out from the track's centre line
    Object.assign(o.userData, { axleX, side: Math.sign(offZ) || 1, offZ, follow: true, radius: Infinity });
    g.add(o);
    out.push(o);
  };
  const frameZ = consist.wheelZ + 0.16;
  if (xs.length === 4) {
    for (const [a, b] of [[xs[0], xs[1]], [xs[2], xs[3]]]) {
      const cx = (a + b) / 2;
      const len = Math.abs(a - b) + 2 * CARRIAGE_WHEEL_R + 0.3;
      for (const side of [-1, 1]) {
        const frame = new THREE.Group();
        frame.add(box(len, 0.32, 0.12, frameMat, 0, 0, 0)); // the side frame, through the axle boxes
        frame.add(box(0.5, 0.32, 0.14, frameMat, 0, 0.3, 0)); // spring nest up to the bolster
        frame.position.set(cx, hubY, side * frameZ);
        add(frame, cx, side * frameZ);
      }
      const bolster = box(0.6, BODY_BOTTOM - (hubY + 0.46), 2 * frameZ + 0.12, frameMat);
      bolster.position.set(cx, (BODY_BOTTOM + hubY + 0.46) / 2, 0);
      add(bolster, cx, 0);
    }
  } else {
    for (const x of xs) {
      for (const side of [-1, 1]) {
        const hanger = new THREE.Group();
        hanger.add(box(0.36, 0.3, 0.14, frameMat, 0, 0, 0)); // axle box
        hanger.add(box(1.4, 0.12, 0.12, frameMat, 0, 0.24, 0)); // leaf spring
        hanger.add(box(0.12, BODY_BOTTOM - hubY - 0.24, 0.12, frameMat, 0, (BODY_BOTTOM - hubY + 0.24) / 2, 0)); // hanger up to the underframe
        hanger.position.set(x, hubY, side * frameZ);
        add(hanger, x, side * frameZ);
      }
    }
  }
  return out;
}

/** The coaches built by makeCarriage: classic DB ones by default, or EC and Railjet ones by their livery. */
export const COACHES: CoachType = {
  build: makeCarriage,
  doors: (c) => [-doorCentre(c.len), doorCentre(c.len)],
};
