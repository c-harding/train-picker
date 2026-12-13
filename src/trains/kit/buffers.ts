import * as THREE from 'three';
import { box, cylX, mesh, TAU } from '../../util';
import { COUPLING_Y } from './parts';

/**
 * Side buffers: on each end the right-hand head (seen facing that end) is convex and the other flat,
 * so meeting pairs slide convex against flat. Round heads on the classic stock, UIC plates on the
 * ICE L; domeR / r is the convex face's dome radius, t the thickness at the rim.
 */
export const ROUND_HEAD = { r: 0.226, t: 0.062, domeR: 0.615 };
export const BUFFER_HEAD = { w: 0.5, h: 0.35, t: 0.03, r: 1.5 };
const bufferSag = (dy: number, dz: number) => (dy * dy + dz * dz) / (2 * BUFFER_HEAD.r);
const BUFFER_DOME = bufferSag(BUFFER_HEAD.h / 2, BUFFER_HEAD.w / 2); // how far a convex plate's middle stands proud of its rim
/** Whether the buffer at z on an end facing dir is the convex one (facing +x your right is −z). */
const bufferConvex = (z: number, dir: number) => Math.sign(z) === -Math.sign(dir);
/** A plate head, its back at x = 0, its face towards dir. */
function makeBufferHead(convex: boolean, dir: number, m: THREE.Material): THREE.Mesh {
  const B = BUFFER_HEAD;
  const geo = new THREE.BoxGeometry(B.t, B.h, B.w, 1, 8, 10).translate((dir * B.t) / 2, 0, 0);
  if (convex) {
    const p = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      if (p.getX(i) * dir < B.t * 0.75) continue; // the face only
      p.setX(i, p.getX(i) + dir * (BUFFER_DOME - bufferSag(p.getY(i), p.getZ(i))));
    }
    geo.computeVertexNormals();
  }
  return new THREE.Mesh(geo, m);
}
/** A round head facing dir at z: its origin the middle of its disc. */
function bufferHead(dir: number, z: number, material: THREE.Material): THREE.Group {
  const head = new THREE.Group();
  head.add(cylX(ROUND_HEAD.r, ROUND_HEAD.t, material));
  if (bufferConvex(z, dir)) {
    const R = ROUND_HEAD.domeR;
    const cap = Math.asin(ROUND_HEAD.r / R);
    const dome = new THREE.SphereGeometry(R, 20, 6, 0, TAU, 0, cap)
      .rotateZ(-dir * (Math.PI / 2)) // cap's axis along dir
      .translate(dir * (ROUND_HEAD.t / 2 - R * Math.cos(cap)), 0, 0); // rim on the disc's face
    head.add(mesh(dome, material));
  }
  head.position.set(0, COUPLING_Y, z);
  return head;
}
/** One side buffer, in its group g's frame: where its plunger starts, its head's face at full reach and now. */
export interface SideBuffer {
  g: THREE.Object3D;
  z: number;
  dir: number;
  plate: boolean;
  convex: boolean;
  housing: number;
  rest: number;
  face: number;
  plunger: THREE.Object3D;
  head: THREE.Object3D;
}
/** Places a buffer's head with its rim's face at x, the plunger reaching from the housing to it. */
export function setBuffer(b: SideBuffer, x: number): void {
  const depth = b.plate ? BUFFER_HEAD.t : ROUND_HEAD.t;
  const len = Math.max(0.02, (x - b.dir * depth - b.housing) * b.dir);
  b.plunger.scale.x = len;
  b.plunger.position.x = b.housing + (b.dir * len) / 2;
  b.head.position.x = x - b.dir * (b.plate ? depth : depth / 2);
  b.face = x;
}
/** Round buffers (1.128 either side, or `at`) on an end facing dir: plungers from housing(z), heads' faces at full reach at rest. */
export function addRoundBuffers(g: THREE.Object3D, dir: number, housing: (z: number) => number, rest: number, m: THREE.Material, at = 1.128): SideBuffer[] {
  return [-at, at].map((z) => {
    const plunger = cylX(0.103, 1, m, 0, COUPLING_Y, z);
    const head = bufferHead(dir, z, m);
    g.add(plunger, head);
    const b: SideBuffer = { g, z, dir, plate: false, convex: bufferConvex(z, dir), housing: housing(z), rest, face: rest, plunger, head };
    setBuffer(b, rest);
    return b;
  });
}
/** Plate buffers (0.875 either side) on an end facing dir: box housings from hx0 to hx1, plungers on to the heads, their faces at full reach at rest. */
export function addPlateBuffers(g: THREE.Object3D, dir: number, hx0: number, hx1: number, rest: number, dark: THREE.Material, plate: THREE.Material): SideBuffer[] {
  return [-0.875, 0.875].map((z) => {
    g.add(box(Math.abs(hx1 - hx0), 0.35, 0.46, dark, (hx0 + hx1) / 2, COUPLING_Y, z));
    const plunger = box(1, 0.16, 0.16, dark, 0, COUPLING_Y, z);
    const head = makeBufferHead(bufferConvex(z, dir), dir, plate);
    head.position.set(0, COUPLING_Y, z);
    g.add(plunger, head);
    const b: SideBuffer = { g, z, dir, plate: true, convex: bufferConvex(z, dir), housing: hx1, rest, face: rest, plunger, head };
    setBuffer(b, rest);
    return b;
  });
}
/** How far a head's face stands proud of its rim at (dy, dz) from its middle (null: off the head). */
export function headProud(b: SideBuffer, dy: number, dz: number): number | null {
  if (b.plate) {
    if (Math.abs(dy) > BUFFER_HEAD.h / 2 || Math.abs(dz) > BUFFER_HEAD.w / 2) return null;
    return b.convex ? BUFFER_DOME - bufferSag(dy, dz) : 0;
  }
  const r2 = dy * dy + dz * dz;
  if (r2 > ROUND_HEAD.r ** 2) return null;
  const R = ROUND_HEAD.domeR;
  return b.convex ? Math.sqrt(R * R - r2) - Math.sqrt(R * R - ROUND_HEAD.r ** 2) : 0;
}
