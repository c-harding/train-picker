import * as THREE from 'three';
import { box, mat, mesh } from '../../util';
import { CONTACT_WIRE_Y } from '../../railway';
import { consist } from '../consist';

/** How far in from the body's end a folded pantograph reaches (it stands 1 m in; its arm lies 1.6 m further in, plus the rod). */
export const FOLDED_PANTO_REACH = 1.0 + 1.6 + 0.05;
export const PANTOGRAPH_GREY = 0x8c9196;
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
  // Raised: head at the contact wire. Folded: both arms lying flat above the plate.
  const headY = raised ? CONTACT_WIRE_Y - 0.06 : top + 0.22;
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
  for (const z of [-0.45, 0.45]) rod(kneeP, new THREE.Vector3(headX, headY, z), 0.03);
  g.add(box(0.12, 0.06, 1.95, mat(0x2a2e31, { roughness: 0.8 }), headX, headY, 0));
}
/** A unit's pantograph on its roof: on a flat roof at height flatRoof, or with its plate sunk into the arched roof until its bottom edges touch it. */
export function addUnitPantograph(g: THREE.Group, x: number, knee: number, raised: boolean, flatRoof?: number, plateColor?: number): void {
  const D = consist.dim;
  const plateW = 1.2;
  const roofAtEdge = D.eaves + D.roofRise * Math.sqrt(1 - (plateW / 2 / (D.width / 2)) ** 2);
  addPantograph(g, x, knee, raised, flatRoof ?? roofAtEdge, plateColor);
}
