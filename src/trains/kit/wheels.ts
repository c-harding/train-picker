import * as THREE from 'three';
import { box, mat, mesh, shared } from '../../util';
import { RAIL_TOP } from '../../railway';
import type { Car, Rod } from '../types';
import { consist } from '../consist';

export const WHEEL_RADIUS = 0.574;
/** Distance of the crank pin (where the coupling rod attaches) from the wheel centre. */
const CRANK = 0.287;
/** A wheel's rim: its width, and its flange's on its inner side (the rest the tread, centred over the rail: see registry). */
export const WHEEL_W = 0.135;
export const FLANGE_T = 0.03;
/** How far out from the track's middle a wheel's outer face is. */
export const wheelFaceZ = () => consist.wheelZ + WHEEL_W / 2;
/** A steam locomotive's connecting rods: outside the wheels and the coupling rods. */
export const driveZ = () => wheelFaceZ() + 0.2875;

const wheelMat = shared(mat(0x2c2c2c));
const flangeGeos = new Map<number, THREE.BufferGeometry>();
const flangeGeo = (r: number) => {
  let g = flangeGeos.get(r);
  // about 3 cm deep below the tread: any deeper shows cutting into the rail
  if (!g) flangeGeos.set(r, (g = new THREE.CylinderGeometry(r + 0.03, r + 0.03, FLANGE_T, 24).rotateX(Math.PI / 2)));
  return g;
};
const rodMat = shared(mat(0xb0b6bb, { metalness: 0.7, roughness: 0.3 }));
/** An axle's radius, for a wheel's. */
const axleR = (r: number) => 0.16 * r;
/** The axle between a pair of wheels of radius r, from one's inner face to the other's (a little into each). */
const axleGeo = (r: number) => new THREE.CylinderGeometry(axleR(r), axleR(r), 2 * consist.wheelZ - WHEEL_W + 0.02, 12).rotateX(Math.PI / 2);

/**
 * A wheel (the right-hand one with the axle across to its pair); with a crank phase, also a pin on its outer face for the coupling rod.
 * With a centre material (the loco's red), it gets a black tyre round a coloured centre.
 */
export function makeWheel(side: number, crankPhase?: number, centreMat?: THREE.Material, r = WHEEL_RADIUS, crank = CRANK): THREE.Group {
  const w = new THREE.Group();
  w.userData.radius = r;
  w.add(mesh(new THREE.CylinderGeometry(r, r, WHEEL_W, 24).rotateX(Math.PI / 2), wheelMat));
  // The axle across to the other wheel: carried by the right-hand one (turning with it about its own line)
  if (side > 0) w.add(mesh(axleGeo(r), wheelMat, 0, 0, -consist.wheelZ));
  // Flange: the rim's inner side (towards the track centre), reaching below the rail head just inside the rail
  w.add(mesh(flangeGeo(r), wheelMat, 0, 0, -side * (WHEEL_W - FLANGE_T) / 2));
  if (centreMat) {
    const centre = new THREE.CylinderGeometry(r - 0.103, r - 0.103, WHEEL_W + 0.021, 24).rotateX(Math.PI / 2);
    w.add(mesh(centre, centreMat));
  }
  if (crankPhase !== undefined) {
    const pin = new THREE.CylinderGeometry(0.082, 0.082, 0.164, 10).rotateX(Math.PI / 2);
    w.add(mesh(pin, rodMat, crank * Math.cos(crankPhase), crank * Math.sin(crankPhase), side * (WHEEL_W / 2 + 0.0415)));
  }
  return w;
}

/**
 * Add wheels at the given x positions on both sides. With `coupled`, each side also
 * gets one coupling rod joining all its wheels; the sides are a quarter turn apart.
 */
export function addWheels(
  car: THREE.Group,
  xs: number[],
  coupled = false,
  centreMat?: THREE.Material,
  r = WHEEL_RADIUS,
  crank = CRANK,
): Pick<Car, 'wheels' | 'rods'> {
  const wheels: THREE.Object3D[] = [];
  const rods: Rod[] = [];
  for (const side of [-1, 1]) {
    const phase = side > 0 ? 0 : Math.PI / 2;
    for (const x of xs) {
      const w = makeWheel(side, coupled ? phase : undefined, centreMat, r, crank);
      w.position.set(x, RAIL_TOP + r, side * consist.wheelZ);
      Object.assign(w.userData, { axleX: x, side, follow: !coupled }); // carriage bogies follow the track
      car.add(w);
      wheels.push(w);
    }
    if (coupled) {
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const rod = box(maxX - minX + 0.328, 0.123, 0.082, rodMat);
      car.add(rod);
      rods.push({ mesh: rod, phase, midX: (minX + maxX) / 2, z: side * (wheelFaceZ() + 0.1435), y: RAIL_TOP + r, radius: r, crank });
    }
  }
  return { wheels, rods };
}
