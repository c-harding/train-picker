import * as THREE from 'three';
import { box, mat, mesh } from '../../util';
import { CONTACT_WIRE_Y, STAGGER } from '../../railway';
import { consist } from '../consist';

/** How far in from the body's end a folded pantograph reaches (it stands 1 m in; its arm lies 1.6 m further in, plus the rod). */
export const FOLDED_PANTO_REACH = 1.0 + 1.6 + 0.05;
export const PANTOGRAPH_GREY = 0x8c9196;
/**
 * The head's two contact strips, side by side along the track: each flat for a little more than
 * the wire's stagger either side, then a horn curving down at each end (so the wire can't catch
 * under it): how far apart, their radius, the flat's half-length, and the horns' radius and sweep.
 * A unit may have narrower heads (pantoWidth: the Swiss 1.45 m), their flats shorter (and the
 * wire's stagger with them: see wireStagger).
 */
const STRIP = { apart: 0.44, r: 0.025, margin: 0.15, horn: 0.25, sweep: (100 * Math.PI) / 180 };
const stripFlat = () => {
  const w = consist.unit?.pantoWidth;
  return w ? w / 2 - STRIP.horn : STAGGER + STRIP.margin;
};
/** How far the wire may zigzag for this train's pantographs: their flat, less the margin (at most the usual STAGGER). */
export const wireStagger = () => Math.min(STAGGER, stripFlat() - STRIP.margin);
function stripGeometry(): THREE.BufferGeometry {
  const { horn, sweep } = STRIP;
  const flat = stripFlat();
  const pts: THREE.Vector3[] = [];
  const hornPts = (side: number) =>
    Array.from({ length: 9 }, (_, i) => {
      const a = (sweep * i) / 8;
      return new THREE.Vector3(0, -horn * (1 - Math.cos(a)), side * (flat + horn * Math.sin(a)));
    });
  pts.push(...hornPts(-1).reverse(), ...hornPts(1));
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 48, STRIP.r, 6, false);
}
/**
 * A pantograph that moves: how far raised (0 folded, 1 raised) and heading, whether it rises driving
 * forwards, and posing it. Each is found on its head's userData.pantograph (see trainPantographs).
 */
export interface LivePantograph {
  k: number;
  target: number;
  raisedAhead: boolean;
  pose: (k: number) => void;
}
/** Seconds to rise or fold all the way. */
const PANTO_TIME = 3;
/** A train's pantographs, from its cars' objects. */
export function trainPantographs(objs: THREE.Object3D[]): LivePantograph[] {
  const found: LivePantograph[] = [];
  for (const o of objs) o.traverse((q) => q.userData.pantograph && found.push(q.userData.pantograph));
  return found;
}
/**
 * Raises or folds a train's pantographs for the way it is driven: at once, or moving there over time
 * (updatePantographs). Driven from its back, a train with a folded pantograph swaps them: the raised
 * ones fold and the folded ones rise. (One with only raised ones keeps them up.)
 */
export function setPantographs(pantographs: LivePantograph[], reversed: boolean, instant: boolean): void {
  const swap = reversed && pantographs.some((p) => !p.raisedAhead);
  for (const p of pantographs) {
    p.target = Number(swap ? !p.raisedAhead : p.raisedAhead);
    if (instant) p.pose((p.k = p.target));
  }
}
/** Whether every pantograph is where it's set (none still rising or folding). */
export const pantographsSettled = (pantographs: LivePantograph[]) => pantographs.every((p) => p.k === p.target);
/** Moves the pantographs on towards their settings, over dt seconds. */
export function updatePantographs(pantographs: LivePantograph[], dt: number): void {
  for (const p of pantographs) {
    if (p.k === p.target) continue;
    const step = dt / PANTO_TIME;
    p.pose((p.k = p.target > p.k ? Math.min(p.target, p.k + step) : Math.max(p.target, p.k - step)));
  }
}

/**
 * A single-arm pantograph at x, its base plate's bottom at baseBottom; knee +1 if the arm's knee
 * points towards +x, −1 towards −x. A linkage: the head rises straight up above the plate, raised
 * to the contact wire or folded down with both arms lying almost flat (the horns clear of the
 * plate), the knee wherever the two arms meet.
 */
export function addPantograph(g: THREE.Group, x: number, knee: number, raisedAhead: boolean, baseBottom: number, plateColor?: number): void {
  const metal = mat(PANTOGRAPH_GREY, { metalness: 0.5, roughness: 0.4 });
  const plate = plateColor === undefined ? metal : mat(plateColor, { roughness: 0.5 });
  const plateH = 0.08;
  g.add(box(1.1, plateH, 1.2, plate, x, baseBottom + plateH / 2, 0));
  const top = baseBottom + plateH;
  // The linkage's measurements, from how it stands raised: the strips' tops at the contact wire's
  // underside, the frame (where the upper arms hold the head) a little below
  const FRAME = 0.07;
  const headX = x + knee * 0.2;
  const raisedHead = CONTACT_WIRE_Y - 0.015 - STRIP.r;
  const hinge = new THREE.Vector2(x - knee * 0.4, top + 0.05);
  const raisedKnee = new THREE.Vector2(x + knee * 1.3, (top + raisedHead) / 2 + 0.1);
  const lower = hinge.distanceTo(raisedKnee);
  const upper = raisedKnee.distanceTo(new THREE.Vector2(headX, raisedHead - FRAME));
  /** Where the arms meet with the frame at height y: where circles of their lengths about the hinge and the frame cross (on the knee's side). */
  const kneeAt = (y: number) => {
    const d = new THREE.Vector2(headX, y).sub(hinge);
    const len = d.length();
    const along = (lower * lower - upper * upper + len * len) / (2 * len);
    const off = Math.sqrt(Math.max(0, lower * lower - along * along));
    const u = d.clone().divideScalar(len);
    const perp = new THREE.Vector2(-u.y, u.x);
    const a = hinge.clone().addScaledVector(u, along);
    // (the crossing out towards the knee's side, not back over the hinge)
    const [p, q] = [a.clone().addScaledVector(perp, off), a.clone().addScaledVector(perp, -off)];
    return knee * (p.x - q.x) >= 0 ? p : q;
  };
  // Folded: the frame low enough that the horns just clear the plate, but no lower than the arms
  // can fold (lying along each other)
  const reachY = hinge.y + Math.sqrt(Math.max(0, (lower - upper + 0.01) ** 2 - (headX - hinge.x) ** 2));
  const foldedFrame = Math.max(top + STRIP.horn * (1 - Math.cos(STRIP.sweep)) + STRIP.r + 0.03 - FRAME, reachY);
  const raisedFrame = raisedHead - FRAME;

  /** A rod of radius r, laid between two points as it's posed. */
  const rod = (r: number) => {
    const m = mesh(new THREE.CylinderGeometry(r, r, 1, 8), metal);
    g.add(m);
    return (a: THREE.Vector3, b: THREE.Vector3) => {
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      m.scale.set(1, a.distanceTo(b), 1);
    };
  };
  const lowerArm = rod(0.05);
  const upperArms = [-0.45, 0.45].map((z) => [z, rod(0.03)] as const);
  // The head: a cross-piece each side carried by the arms, posts up to the strips
  const head = new THREE.Group();
  for (const z of [-0.45, 0.45]) {
    head.add(box(STRIP.apart + 0.06, 0.04, 0.05, metal, headX, -FRAME, z));
    for (const s of [-1, 1]) head.add(box(0.03, FRAME, 0.03, metal, headX + (s * STRIP.apart) / 2, -FRAME / 2, z));
  }
  const strip = mat(0x2a2e31, { roughness: 0.8 });
  for (const s of [-1, 1]) head.add(mesh(stripGeometry().translate(headX + (s * STRIP.apart) / 2, 0, 0), strip));
  g.add(head);

  const pose = (k: number) => {
    const frame = foldedFrame + (raisedFrame - foldedFrame) * k * k * (3 - 2 * k); // (easing in and out)
    const kn = kneeAt(frame);
    const kneeP = new THREE.Vector3(kn.x, kn.y, 0);
    lowerArm(new THREE.Vector3(hinge.x, hinge.y, 0), kneeP);
    for (const [z, arm] of upperArms) arm(kneeP, new THREE.Vector3(headX, frame, z));
    head.position.y = frame + FRAME;
  };
  // (as driven forwards: see setPantographs)
  const k = Number(raisedAhead);
  pose(k);
  head.userData.pantograph = { k, target: k, raisedAhead, pose } satisfies LivePantograph;
}
/** A unit's pantograph on its roof: on a flat roof at height flatRoof, or with its plate sunk into the arched roof until its bottom edges touch it. */
export function addUnitPantograph(g: THREE.Group, x: number, knee: number, raised: boolean, flatRoof?: number, plateColor?: number): void {
  const D = consist.dim;
  const plateW = 1.2;
  const roofAtEdge = D.eaves + D.roofRise * Math.sqrt(1 - (plateW / 2 / (D.width / 2)) ** 2);
  addPantograph(g, x, knee, raised, flatRoof ?? roofAtEdge, plateColor);
}
