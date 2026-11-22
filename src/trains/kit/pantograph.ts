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
 * A single-arm pantograph at x, its base plate's bottom at baseBottom: raised to the contact
 * wire or folded flat; knee +1 if the arm's knee points towards +x, −1 towards −x.
 */
export function addPantograph(g: THREE.Group, x: number, knee: number, raised: boolean, baseBottom: number, plateColor?: number): void {
  const metal = mat(PANTOGRAPH_GREY, { metalness: 0.5, roughness: 0.4 });
  const plate = plateColor === undefined ? metal : mat(plateColor, { roughness: 0.5 });
  const plateH = 0.08;
  g.add(box(1.1, plateH, 1.2, plate, x, baseBottom + plateH / 2, 0));
  const top = baseBottom + plateH;
  // Raised: the strips' tops at the contact wire's underside. Folded: both arms lying flat above
  // the plate, the horns' ends just clear of it
  const headY = raised ? CONTACT_WIRE_Y - 0.015 - STRIP.r : top + STRIP.horn * (1 - Math.cos(STRIP.sweep)) + STRIP.r + 0.03;
  const hinge = new THREE.Vector3(x - knee * 0.4, top + 0.05, 0);
  const kneeP = raised
    ? new THREE.Vector3(x + knee * 1.3, (top + headY) / 2 + 0.1, 0)
    : new THREE.Vector3(x + knee * 1.6, top + 0.12, 0);
  const headX = raised ? x + knee * 0.2 : x - knee * 0.2;
  const rod = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
    const geo = new THREE.CylinderGeometry(r, r, a.distanceTo(b), 8)
      .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()))
      .translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    g.add(mesh(geo, metal));
  };
  rod(hinge, kneeP, 0.05);
  // The arms carry the head's frame: a cross-piece each side, joining the strips
  const frameY = headY - 0.07;
  for (const z of [-0.45, 0.45]) {
    rod(kneeP, new THREE.Vector3(headX, frameY, z), 0.03);
    g.add(box(STRIP.apart + 0.06, 0.04, 0.05, metal, headX, frameY, z));
    for (const s of [-1, 1]) g.add(box(0.03, headY - frameY, 0.03, metal, headX + (s * STRIP.apart) / 2, (headY + frameY) / 2, z));
  }
  const strip = mat(0x2a2e31, { roughness: 0.8 });
  for (const s of [-1, 1]) g.add(mesh(stripGeometry().translate(headX + (s * STRIP.apart) / 2, headY, 0), strip));
}
/** A unit's pantograph on its roof: on a flat roof at height flatRoof, or with its plate sunk into the arched roof until its bottom edges touch it. */
export function addUnitPantograph(g: THREE.Group, x: number, knee: number, raised: boolean, flatRoof?: number, plateColor?: number): void {
  const D = consist.dim;
  const plateW = 1.2;
  const roofAtEdge = D.eaves + D.roofRise * Math.sqrt(1 - (plateW / 2 / (D.width / 2)) ** 2);
  addPantograph(g, x, knee, raised, flatRoof ?? roofAtEdge, plateColor);
}
