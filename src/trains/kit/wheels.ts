import * as THREE from 'three';
import { box, mat, mesh, shared } from '../../util';
import { RAIL_TOP, RAIL_W, STANDARD_GAUGE } from '../../railway';
import type { Car, Rod } from '../types';
import { consist } from '../consist';

export const WHEEL_RADIUS = 0.574;
/** Distance of the crank pin (where the coupling rod attaches) from the wheel centre. */
const CRANK = 0.287;
/** A steam locomotive's connecting rods: outside the wheels and the coupling rods (steam: standard gauge). */
export const DRIVE_Z = STANDARD_GAUGE / 2 + 0.062 + 0.39;

const wheelMat = shared(mat(0x2c2c2c));
const FLANGE_T = 0.051;
const flangeGeos = new Map<number, THREE.BufferGeometry>();
const flangeGeo = (r: number) => {
  let g = flangeGeos.get(r);
  // about 3 cm deep below the tread: any deeper shows cutting into the rail
  if (!g) flangeGeos.set(r, (g = new THREE.CylinderGeometry(r + 0.03, r + 0.03, FLANGE_T, 24).rotateX(Math.PI / 2)));
  return g;
};
const rodMat = shared(mat(0xb0b6bb, { metalness: 0.7, roughness: 0.3 }));

/**
 * A wheel; with a crank phase, also a pin on its outer face for the coupling rod.
 * With a centre material (the loco's red), it gets a black tyre round a coloured centre.
 */
export function makeWheel(side: number, crankPhase?: number, centreMat?: THREE.Material, r = WHEEL_RADIUS, crank = CRANK): THREE.Group {
  const w = new THREE.Group();
  w.userData.radius = r;
  w.add(mesh(new THREE.CylinderGeometry(r, r, 0.205, 24).rotateX(Math.PI / 2), wheelMat));
  // Flange: a thin rim on the inside face (towards the track centre), reaching
  // below the rail head just inside the rail
  const flangeZ = consist.halfGauge - RAIL_W / 2 - 0.005 - FLANGE_T / 2; // flange centre, measured from the track centre (5 mm clear of the rail)
  w.add(mesh(flangeGeo(r), wheelMat, 0, 0, -side * (consist.wheelZ - flangeZ)));
  if (centreMat) {
    const centre = new THREE.CylinderGeometry(r - 0.103, r - 0.103, 0.226, 24).rotateX(Math.PI / 2);
    w.add(mesh(centre, centreMat));
  }
  if (crankPhase !== undefined) {
    const pin = new THREE.CylinderGeometry(0.082, 0.082, 0.164, 10).rotateX(Math.PI / 2);
    w.add(mesh(pin, rodMat, crank * Math.cos(crankPhase), crank * Math.sin(crankPhase), side * 0.144));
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
      rods.push({ mesh: rod, phase, midX: (minX + maxX) / 2, z: side * (consist.wheelZ + 0.246), y: RAIL_TOP + r, radius: r, crank });
    }
  }
  return { wheels, rods };
}
