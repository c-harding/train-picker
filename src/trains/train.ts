import * as THREE from 'three';
import { loadLetterFont } from '../wallLetters';
import { box, disposeTree, mat, mesh, shared } from '../util';
import { RAIL_TOP } from '../railway';
import type { Car, Drawbar } from './types';
import { type Consist, consist, withConsist } from './consist';
import { CARRIAGE_HOOK_REACH, COUPLING_Y, dualLampMaterial, HOOK_REACH, lampMaterial } from './kit/parts';
import { type LivePantograph, setPantographs, trainPantographs } from './kit/pantograph';
import { BUFFER_HEAD, headProud, ROUND_HEAD, setBuffer } from './kit/buffers';
import { addWheels, driveZ, WHEEL_RADIUS, wheelFaceZ } from './kit/wheels';
import { facingOut } from './kit/facing';
import { UNIT_WHEEL_R } from './kit/units';
import { GANGWAY, gangwayOutline, gangwayShape } from './kit/carriage';
import { state } from '../state';
import { trackPose } from '../layout';
import { camera, redraw, renderer, REVERSED, scene, STILL } from '../scene';
import { rebrand } from './kit/lettering';
import { type Chain, layChain } from './chain';

/** A built train: its cars and what joins them, placed on the track every frame by placeTrain. */
export interface TrainParts {
  cars: Car[];
  couplings: THREE.Group[];
  gangwayLinks: GangwayLink[];
  /** Bellows between a unit's car bodies, and for each the index of the car ahead of it. */
  joints: THREE.Mesh[];
  jointCars: number[];
  drawbars: Drawbar[];
  talgoSets: TalgoSet[];
  /** The pantographs on its cars. */
  pantographs: LivePantograph[];
}

/** The outline (across, height) of the bellows between two of a unit's car bodies. */
function jointProfile(): [number, number][] {
  const D = consist.dim;
  // (gangway surrounds on the cars' ends: as round them)
  const own = consist.unit?.gangway;
  if (own) return gangwayOutline(own);
  const hw = (D.width - 0.2) / 2;
  const [jb, jt] = consist.unit?.joint?.() ?? [D.bodyBottom + 0.05, D.eaves + 0.05];
  // (a body whose sides curve: the bellows' sides as far in from them all the way up)
  const curved = consist.unit?.halfWidth;
  if (curved) {
    const n = 24;
    const inset = consist.unit?.jointInset ?? D.width / 2 - hw;
    const side = Array.from({ length: n + 1 }, (_, i) => jb + ((jt - jb) * i) / n).map((yy) => [curved(yy) - inset, yy] as [number, number]);
    return [...side, ...[...side].reverse().map(([z, yy]) => [-z, yy] as [number, number])];
  }
  const y0 = jb;
  let y1 = jt;
  const r = 0.3;
  // Under the arched roof at a car's end: lower the top until its rounded corners stay 3 cm inside
  const inside = (z: number, y: number) => y <= D.eaves || Math.abs(z) + 0.03 <= (D.width / 2) * Math.sqrt(Math.max(0, 1 - ((y - D.eaves) / D.roofRise) ** 2));
  const fits = (top: number) => Array.from({ length: 9 }, (_, i) => (i / 8) * (Math.PI / 2)).every((a) => inside(hw - r + Math.cos(a) * r, top - r + Math.sin(a) * r));
  while (y1 > D.eaves && !fits(y1)) y1 -= 0.01;
  const pts: [number, number][] = [];
  const corner = (cz: number, cy: number, a0: number) => {
    // finely, as smooth as the bodies' rounding
    for (let i = 0; i <= 12; i++) {
      const a = a0 + (i / 12) * (Math.PI / 2);
      pts.push([cz + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }

  };
  corner(hw - r, y1 - r, 0);
  corner(-hw + r, y1 - r, Math.PI / 2);
  corner(-hw + r, y0 + r, Math.PI);
  corner(hw - r, y0 + r, (3 * Math.PI) / 2);
  return pts;
}
const JOINT_RINGS = 13;
const JOINT_EMBED = 0.1;
const jointMat = shared(mat(0x1b1c1e, { roughness: 0.95, side: THREE.DoubleSide }));

/** Whether car k, counting the unit's cars and then its coaches, is a hauled coach. */
const isCoach = (k: number) => k >= consist.unitCars.length;
const carLen = (k: number) => (isCoach(k) ? consist.coaches[k - consist.unitCars.length] : consist.unitCars[k]).len;

/**
 * Rubber bellows between two car bodies, its end rings fixed to the cars' ends so on curves
 * it stretches outside and squashes inside; its vertices are rewritten in world space every frame.
 */
function makeJoint(profile: [number, number][]): THREE.Mesh {
  const P = profile.length;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(JOINT_RINGS * P * 3), 3));
  const idx: number[] = [];
  for (let r = 0; r < JOINT_RINGS - 1; r++)
    for (let i = 0; i < P; i++) {
      const a = r * P + i;
      const b = r * P + ((i + 1) % P);
      idx.push(a, b, a + P, b, b + P, a + P);
    }
  geo.setIndex(idx);
  const color = consist.unit?.jointColor;
  const m = new THREE.Mesh(geo, color === undefined ? jointMat : mat(color, { roughness: 0.9, side: THREE.DoubleSide }));
  m.frustumCulled = false;
  m.castShadow = true; // (else the sun shines through between the cars)
  m.receiveShadow = true;
  m.userData.profile = profile;
  return m;
}
/**
 * (ICE L) A single axle under a gangway, carrying both cars' ends, set on the rails every frame.
 * at: its place along the train (as a car's offset).
 */
type TalgoSet = { obj: THREE.Group; wheels: THREE.Object3D[]; at: number };
function makeTalgoSet(at: number, color: number): TalgoSet {
  const g = new THREE.Group();
  const dark = mat(color, { roughness: 0.7 });
  const { wheels } = addWheels(g, [0], false, undefined, UNIT_WHEEL_R);
  const hub = RAIL_TOP + UNIT_WHEEL_R;
  const frameZ = wheelFaceZ() + 0.1175;
  const top = RAIL_TOP + 2 * UNIT_WHEEL_R + 0.06; // just under the wheel arch
  for (const side of [-1, 1]) {
    // an axle box and a frame post each side, a beam across under the gangway
    g.add(box(0.36, 0.3, 0.14, dark, 0, hub, side * frameZ));
    g.add(box(0.14, top - hub, 0.14, dark, 0, (hub + top) / 2, side * frameZ));
  }
  g.add(box(0.3, 0.1, 2 * frameZ + 0.14, dark, 0, top - 0.05, 0));
  return { obj: g, wheels, at };
}
function placeTalgoSets(p: TrainParts, chain: Chain): void {
  for (const t of p.talgoSets) {
    const q = trackPose(chain.at(t.at));
    t.obj.position.set(q.x, 0, q.z);
    t.obj.rotation.y = q.yaw;
    for (const w of t.wheels) w.rotation.z = -(state.s + consist.leadAhead) / UNIT_WHEEL_R;
  }
}
const drawbarA = new THREE.Vector3();
const drawbarB = new THREE.Vector3();
function placeDrawbars(p: TrainParts): void {
  for (const { mesh: m, k, inA, inB, y } of p.drawbars) {
    const ahead = p.cars[k];
    const behind = p.cars[k + 1];
    // each pivot inA / inB in from its car's end
    drawbarA.set(-(consist.unitCars[k].len / 2 - inA), y, 0);
    ahead.obj.localToWorld(drawbarA);
    drawbarB.set(consist.unitCars[k + 1].len / 2 - inB, y, 0);
    behind.obj.localToWorld(drawbarB);
    m.position.addVectors(drawbarA, drawbarB).multiplyScalar(0.5);
    m.scale.z = drawbarA.distanceTo(drawbarB);
    m.lookAt(drawbarA);
  }
}

const jointA = new THREE.Vector3();
const jointB = new THREE.Vector3();
function placeJoints(p: TrainParts): void {
  const D = consist.dim;
  p.joints.forEach((j, n) => {
    const k = p.jointCars[n];
    const profile = j.userData.profile as [number, number][];
    const P = profile.length;
    const ahead = p.cars[k];
    const behind = p.cars[k + 1];
    ahead.obj.updateMatrixWorld();
    behind.obj.updateMatrixWorld();
    // coaches' bodies run right to their ends
    // (gangway surrounds on the cars' ends: from their faces, smooth as between coaches)
    const surround = isCoach(k) ? undefined : consist.unit?.gangway;
    const gap = isCoach(k) ? 0 : D.jointGap / 2 - (surround?.depth ?? 0);
    const xa = -carLen(k) / 2 + gap + JOINT_EMBED;
    const xb = carLen(k + 1) / 2 - gap - JOINT_EMBED;
    const cy = profile.reduce((a, p) => a + p[1], 0) / P;
    const pos = j.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let r = 0; r < JOINT_RINGS; r++) {
      const t = r / (JOINT_RINGS - 1);
      // Folds: every other ring tucked in a little; the end rings (inside the bodies, see
      // JOINT_EMBED) and the next ones out, at the bodies' faces, not: so they meet them at their widest
      const tuck = !surround && r > 1 && r < JOINT_RINGS - 2 && r % 2 === 0 ? 0.06 : 0;
      for (let i = 0; i < P; i++) {
        const [z, y] = profile[i];
        const len = Math.hypot(z, y - cy);
        const f = tuck ? Math.max(0, 1 - tuck / len) : 1;
        const zz = z * f;
        const yy = cy + (y - cy) * f;
        ahead.obj.localToWorld(jointA.set(xa, yy, zz));
        behind.obj.localToWorld(jointB.set(xb, yy, zz));
        jointA.lerp(jointB, t);
        pos.setXYZ(r * P + i, jointA.x, jointA.y, jointA.z);
      }
    }
    pos.needsUpdate = true;
    j.geometry.computeVertexNormals();
  });
}

/**
 * Screw couplings between each pair of neighbouring vehicles' draw hooks: a pair
 * of side links with a threaded turnbuckle in the middle. Re-aimed every frame so
 * each stays straight between its hooks on curves; the links run along local z.
 */
const couplingIron = shared(mat(0x2a2d31, { metalness: 0.4, roughness: 0.6 }));
function makeCoupling(): THREE.Group {
  const c = new THREE.Group();
  for (const dx of [-0.072, 0.072]) c.add(box(0.041, 0.051, 1, couplingIron, dx, 0, 0));
  c.add(mesh(new THREE.CylinderGeometry(0.057, 0.057, 0.164, 12).rotateX(Math.PI / 2), couplingIron)); // turnbuckle
  c.add(box(0.246, 0.025, 0.025, couplingIron, 0, 0.072, 0)); // its handle
  return c;
}
const couplingFront = new THREE.Vector3();
const couplingBack = new THREE.Vector3();

/**
 * Gangway bellows between neighbouring carriages' surrounds, its faces pinned to both every
 * frame so on curves it stretches outside and squeezes inside instead of leaving a gap.
 */
interface GangwayLink {
  mesh: THREE.Mesh;
  /** Per vertex: across (local z of the carriages), height, and which end (+1 front, -1 back). */
  rest: Float32Array;
}

function makeGangwayLink(): GangwayLink {
  // Exactly the surrounds' shape (see addCarriageEnd), so the three read as one piece
  const geo = new THREE.ExtrudeGeometry(gangwayShape(), { depth: 1, bevelEnabled: false, curveSegments: 10 });
  const pos = geo.attributes.position;
  const rest = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    // across, mirrored: the extrusion runs towards the carriage ahead (their +x), so
    // without the mirror the mapping flips handedness and turns the faces inside out
    rest[i * 3] = -pos.getX(i);
    rest[i * 3 + 1] = pos.getY(i); // height: the outline is drawn at its real heights
    rest[i * 3 + 2] = pos.getZ(i) > 0.5 ? 1 : -1; // extruded end: 1 = towards the carriage ahead
  }
  // ExtrudeGeometry's group 0 is the end caps, which would sit exactly on the
  // surrounds' faces and flicker; only the sides (group 1) are drawn.
  const link = new THREE.Mesh(geo, [new THREE.MeshBasicMaterial({ visible: false }), mat(0x1b1c1e, { roughness: 0.95 })]);
  link.frustumCulled = false; // its vertices move every frame
  return { mesh: link, rest };
}

/** Builds the train for the current rolling stock: its cars and what joins them, measured but not yet placed. */
export function buildTrain(): TrainParts {
  const t = consist.type;
  const tr = t.traction;
  const buildCoaches = () => consist.coaches.map((c, i) => t.coaches!.build(c, i));
  let p: TrainParts;
  if (tr.vehicle === 'loco') {
    // (coaches first: a driving trailer sets the cab window length the loco matches)
    const coaches = buildCoaches();
    const cars = [tr.build(coaches[coaches.length - 1]?.cabWindowLen), ...coaches];
    p = { cars, couplings: cars.slice(1).map(() => makeCoupling()), gangwayLinks: cars.slice(2).map(() => makeGangwayLink()), joints: [], jointCars: [], drawbars: [], talgoSets: [], pantographs: [] };
  } else {
    const u = tr;
    const own = consist.unitCars;
    const lead = own.map((c, i) => u.build(c, i));
    const coaches = buildCoaches();
    const cars = [...lead, ...coaches];
    // (bellows within a unit, not between coupled cabs; a gangway between hauled coaches)
    const jointCars = [...own.flatMap((c, k) => (k < own.length - 1 && !c.cabRear && !u.shortCoupled ? [k] : [])), ...coaches.slice(1).map((_, i) => own.length + i)];
    p = {
      cars, couplings: [], gangwayLinks: [], jointCars,
      joints: jointCars.map((k) => makeJoint(isCoach(k) ? t.coaches!.gangway!() : jointProfile())),
      drawbars: u.drawbars?.(cars) ?? [],
      pantographs: [],
      talgoSets: u.gangwayAxles === undefined ? [] : own.flatMap((c, k) => (k < own.length - 1 && c.role !== 'power' ? [makeTalgoSet((c.offset - c.len / 2 + own[k + 1].offset + own[k + 1].len / 2) / 2, u.gangwayAxles!)] : [])),
    };
  }
  measureCars(p.cars);
  facingOut(p.cars.map((c) => c.obj));
  p.pantographs = trainPantographs(p.cars.map((c) => c.obj));
  return p;
}
/** Every object of a built train. */
export const partObjects = (p: TrainParts) => [...p.cars.map((c) => c.obj), ...p.couplings, ...p.gangwayLinks.map((l) => l.mesh), ...p.joints, ...p.drawbars.map((d) => d.mesh), ...p.talgoSets.map((t) => t.obj)];
const noParts = (): TrainParts => ({ cars: [], couplings: [], gangwayLinks: [], joints: [], jointCars: [], drawbars: [], talgoSets: [], pantographs: [] });
/** The train shown on the track. */
export let train = noParts();
/**
 * A train built for c (once its lettering's font has loaded), not yet shown: its shaders compiled
 * meanwhile without holding up the page (see swapTrain).
 */
export async function prepareTrain(c: Consist): Promise<TrainParts> {
  await loadLetterFont();
  const p = withConsist(c, buildTrain);
  // (?reverse: each car and Talgo set mirrored across its centre line, so seen in the mirrored picture it's the right way round)
  if (REVERSED) for (const o of [...p.cars.map((c) => c.obj), ...p.talgoSets.map((t) => t.obj)]) o.scale.z = -1;
  const all = new THREE.Group();
  for (const o of partObjects(p)) all.add(o);
  await renderer.compileAsync(all, camera, scene);
  for (const o of partObjects(p)) all.remove(o);
  return p;
}
/** Frees a prepared train that won't be shown. */
export function discardTrain(p: TrainParts): void {
  for (const o of partObjects(p)) disposeTree(o);
}
/** Shows p (see prepareTrain) in place of the shown train, which is freed. */
export function swapTrain(p: TrainParts): void {
  for (const o of partObjects(train)) {
    scene.remove(o);
    disposeTree(o);
  }
  train = p;
  for (const o of partObjects(train)) scene.add(o);
  if (state.reversed) {
    setPantographs(train.pantographs, true, true);
    setEndLamps(train, true);
  }
  redraw();
}

/** Rebuilds the shown train's branding (its logos and lettering) for the current stock, the rest of it left as it is. */
export function rebrandTrain(): void {
  for (const o of partObjects(train)) rebrand(o);
  facingOut(train.cars.map((c) => c.obj));
  redraw();
}

/** Whether the train is being driven from its back. */
export const trainReversed = () => state.reversed;
/** Whether the train has a cab at its back too, to be driven from (a multiple unit, or coaches ending in a driving trailer). */
export const canReverse = () => (consist.unit ? !consist.unit.singleEnded : !!consist.coaches.at(-1)?.drivingTrailer);
/** Turns the train round to be driven from its back (or front again): its end lamps swapped, its pantographs too (moving there, unless `instant` or ?still). */
export function setTrainReversed(reversed: boolean, instant = false): void {
  if (state.reversed === reversed) return;
  state.reversed = reversed;
  setPantographs(train.pantographs, reversed, instant || STILL);
  setEndLamps(train, reversed);
}
/**
 * The lamps at the train's two ends, lit for travel one way: headlights (white) at the leading
 * end and tail lamps (red) at the other; `reversed`, leading with the last car's back.
 */
function setEndLamps(p: TrainParts, reversed: boolean): void {
  const [first, last] = [p.cars[0], p.cars.at(-1)];
  if (!first || !last) return;
  const endLamps = (c: Car, front: boolean, leading: boolean) => {
    // (within a few metres of that end's face, where a cab's lamps are, buffers ahead of them;
    // measured in the car's own frame)
    c.obj.updateMatrixWorld(true);
    c.obj.traverse((o) => {
      // (a mesh of several materials is never a lamp)
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m || Array.isArray(m)) return;
      const kind = m.userData.lamp as 'white' | 'red' | undefined;
      if (!kind || !c.localBox) return;
      const x = c.obj.worldToLocal(new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3())).x;
      if (front ? x < c.localBox.max.x - 3.5 : x > c.localBox.min.x + 3.5) return;
      // (a lamp that's either changes colour; one of each kind just lights or goes out)
      (o as THREE.Mesh).material = m.userData.dual ? dualLampMaterial(leading, !leading) : lampMaterial(kind, (kind === 'white') === leading);
    });
  };
  endLamps(first, true, !reversed);
  endLamps(last, false, reversed);
}

/** Each car's extent in its own frame (measured before it's placed on the track). */
function measureCars(cars: Car[]): void {
  for (const c of cars) {
    c.obj.position.set(0, 0, 0);
    c.obj.rotation.set(0, 0, 0);
    c.obj.updateMatrixWorld(true);
    c.localBox = new THREE.Box3().setFromObject(c.obj);
  }
}

const gangwayPoint = new THREE.Vector3();

function placeGangways(p: TrainParts): void {
  const face = consist.carriageLen / 2 + GANGWAY.depth; // surround's outer face, from the carriage centre
  p.gangwayLinks.forEach((link, j) => {
    const ahead = p.cars[j + 1];
    const behind = p.cars[j + 2];
    const pos = link.mesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const across = link.rest[i * 3];
      const y = link.rest[i * 3 + 1];
      // Both carriages' local +z is the same side, so "across" maps straight onto it
      if (link.rest[i * 3 + 2] > 0) ahead.obj.localToWorld(gangwayPoint.set(-face, y, across));
      else behind.obj.localToWorld(gangwayPoint.set(face, y, across));
      pos.setXYZ(i, gangwayPoint.x, gangwayPoint.y, gangwayPoint.z);
    }
    pos.needsUpdate = true;
    link.mesh.geometry.computeVertexNormals();
  });
}

/** Tip of a vehicle's rear draw hook, in its own frame. */
const rearHookX = (i: number) =>
  (i === 0 ? -consist.leadLength / 2 - 0.144 - HOOK_REACH + consist.leadBufferSetback : -consist.carriageLen / 2 - CARRIAGE_HOOK_REACH) + 0.041;

function placeCouplings(p: TrainParts): void {
  p.couplings.forEach((coupling, k) => {
    const ahead = p.cars[k];
    const behind = p.cars[k + 1];
    couplingFront.set(rearHookX(k), COUPLING_Y, 0);
    ahead.obj.localToWorld(couplingFront);
    couplingBack.set(consist.carriageLen / 2 + CARRIAGE_HOOK_REACH - 0.041, COUPLING_Y, 0);
    behind.obj.localToWorld(couplingBack);
    coupling.position.addVectors(couplingFront, couplingBack).multiplyScalar(0.5);
    const len = couplingFront.distanceTo(couplingBack);
    coupling.children[0].scale.z = len;
    coupling.children[1].scale.z = len;
    coupling.lookAt(couplingFront);
  });
}

const wheelWorld = new THREE.Vector3();
const bufferPoint = new THREE.Vector3();
const [hungA, hungB] = [new THREE.Vector3(), new THREE.Vector3()];

const swivelAt = new THREE.Vector3();
/**
 * Each car's end swivels (see endSwivel) turned by half the angle between it and the car it meets
 * (whichever neighbour is nearer the swivel), so the two faces lie flush; at the train's ends square.
 */
function placeEndSwivels(p: TrainParts): void {
  for (const [k, c] of p.cars.entries()) {
    const swivels: THREE.Object3D[] = (c.obj.userData.endSwivels ??= (() => {
      const found: THREE.Object3D[] = [];
      c.obj.traverse((o) => o.userData.endSwivel && found.push(o));
      return found;
    })());
    for (const s of swivels) {
      s.getWorldPosition(swivelAt);
      const near = [p.cars[k - 1], p.cars[k + 1]].filter((n) => n).sort((a, b) => a!.obj.position.distanceTo(swivelAt) - b!.obj.position.distanceTo(swivelAt))[0];
      // (only one coupled to it: its end within a car's half-length plus a metre of this end)
      const coupled = near && near.obj.position.distanceTo(swivelAt) < c.obj.position.distanceTo(swivelAt) + 1;
      const d = coupled ? THREE.MathUtils.euclideanModulo(near.obj.rotation.y - c.obj.rotation.y + Math.PI, 2 * Math.PI) - Math.PI : 0;
      // (mirrored across the car, ?reverse, the turn's sense flips)
      s.rotation.y = (d / 2) * Math.sign(c.obj.scale.z);
    }
  }
}

export function placeTrain(p: TrainParts): void {
  if (!p.cars.length) return; // (not built yet)
  // (the wheels turn with the distance run: from the front vehicle's centre, leadAhead ahead of the middle)
  const s = state.s + consist.leadAhead;
  const chain = layChain(p.cars, state.s);
  for (const [ci, c] of p.cars.entries()) {
    const at = chain.cars[ci];
    if (!at) continue; // (carried by its neighbours: below)
    // The body rests on its two pivots, each on the track (see layChain): it lies along the
    // straight line between them (on a curve slightly inside the track)
    const pf = c.pivotFront ?? c.pivot;
    const pb = c.pivotBack ?? c.pivot;
    const fwd = trackPose(at.uf);
    const back = trackPose(at.ub);
    const p = { yaw: Math.atan2(-(fwd.z - back.z), fwd.x - back.x) };
    // The centre lies on the chord between the pivots, pb from the back one
    const k = pb / (pf + pb);
    c.obj.position.set(back.x + (fwd.x - back.x) * k, 0, back.z + (fwd.z - back.z) * k);
    c.obj.rotation.y = p.yaw;
    c.obj.updateMatrixWorld();
    for (const w of c.wheels) {
      w.rotation.z = -s / (w.userData.radius ?? WHEEL_RADIUS);
      // Bogie axles sit on the rails at their own point along the track, turned to match it; the
      // locomotive's short wheelbase stays fixed, which keeps its coupling rods lined up
      if (!w.userData.follow) continue;
      const { axleX, side, offZ } = w.userData as { axleX: number; side: number; offZ?: number };
      // (off the pivot it's nearest, as far along the track as along the body: a bogie's short)
      const q = trackPose(Math.abs(axleX - pf) <= Math.abs(axleX + pb) ? at.uf + axleX - pf : at.ub + axleX + pb);
      const z = offZ ?? side * consist.wheelZ; // offZ: bogie frames and the like sit further out, or on the centre line
      // Local +Z of a heading q.yaw points along (sin yaw, 0, cos yaw)
      wheelWorld.set(q.x + z * Math.sin(q.yaw), w.position.y, q.z + z * Math.cos(q.yaw));
      w.position.copy(c.obj.worldToLocal(wheelWorld));
      w.rotation.y = q.yaw - p.yaw;
    }
    // Rods don't rotate: they stay level and follow the crank pins round in a circle.
    for (const r of c.rods) {
      const a = -s / r.radius + r.phase; // the wheels' angle
      r.mesh.position.set(r.midX + r.crank * Math.cos(a), r.y + r.crank * Math.sin(a), r.z);
    }
    // Piston and connecting rod: the crosshead slides level with the axle; the
    // connecting rod links its pin to the main crank pin as the wheel turns.
    for (const d of c.drive ?? []) {
      const a = -s / d.radius + d.phase;
      const pinX = d.axleX + d.crank * Math.cos(a);
      const pinY = d.axleY + d.crank * Math.sin(a);
      const headX = pinX + Math.sqrt(d.conRod * d.conRod - (pinY - d.axleY) ** 2);
      d.crosshead.position.x = headX;
      d.conRodMesh.position.set((pinX + headX) / 2, (pinY + d.axleY) / 2, d.side * driveZ());
      d.conRodMesh.rotation.z = Math.atan2(d.axleY - pinY, headX - pinX);
      // Piston rod: from the crosshead forward into the cylinder
      const pistonLen = d.cylinderBack - headX + 0.103;
      d.pistonRod.scale.x = pistonLen;
      d.pistonRod.position.x = headX + pistonLen / 2;
    }
  }
  // A hung car (a low-floor tram's) between the facing ends of the cars either side of it: midway
  // between them, pointing from the one behind to the one ahead
  for (const [k, c] of p.cars.entries()) {
    if (isCoach(k) || !consist.unitCars[k]?.hung) continue;
    const [ahead, behind] = [p.cars[k - 1], p.cars[k + 1]];
    if (!ahead || !behind) continue;
    const a = ahead.obj.localToWorld(hungA.set(-carLen(k - 1) / 2, 0, 0));
    const b = behind.obj.localToWorld(hungB.set(carLen(k + 1) / 2, 0, 0));
    c.obj.position.set((a.x + b.x) / 2, 0, (a.z + b.z) / 2);
    c.obj.rotation.y = Math.atan2(-(a.z - b.z), a.x - b.x);
    c.obj.updateMatrixWorld();
  }
  placeEndSwivels(p);
  placeCouplings(p);
  placeGangways(p);
  placeJoints(p);
  placeDrawbars(p);
  placeTalgoSets(p, chain);
  // Sprung buffers: each car's front buffers pushed in as far as the rear buffers of the
  // vehicle ahead reach into them, tried at points across its heads, each face's dome allowed
  // for; never out past full reach, so on curves the inside pair compresses
  for (let k = 1; k < p.cars.length; k++) {
    for (const b of p.cars[k].buffers ?? []) {
      let x = b.rest;
      for (const a of p.cars[k - 1].rearBuffers ?? []) {
        const [hy, hz] = a.plate ? [BUFFER_HEAD.h / 2, BUFFER_HEAD.w / 2] : [ROUND_HEAD.r, ROUND_HEAD.r];
        for (let iy = -2; iy <= 2; iy++) for (let iz = -3; iz <= 3; iz++) {
          const dy = (iy / 2) * hy;
          const dz = (iz / 3) * hz;
          const proud = headProud(a, dy, dz);
          if (proud === null) continue;
          bufferPoint.set(a.face + a.dir * proud, COUPLING_Y + dy, a.z + dz);
          b.g.worldToLocal(a.g.localToWorld(bufferPoint));
          const own = headProud(b, bufferPoint.y - COUPLING_Y, bufferPoint.z - b.z);
          if (own === null) continue; // off this head
          const limit = bufferPoint.x - b.dir * own;
          if ((limit - x) * b.dir < 0) x = limit;
        }
      }
      setBuffer(b, x);
    }
  }
}
