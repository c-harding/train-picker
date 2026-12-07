import * as THREE from 'three';

/**
 * Turns a car's double-sided surfaces whose normals point into it to point out, their triangles
 * wound the other way with them, so each looks as it did. Shadows are looked up a little off a
 * surface along its normal (whichever side is seen): pointing in, that is inside what it covers,
 * and the surface shades itself in stripes. Out is away from a line along the car's middle
 * (stopping its width short of its ends, so over its ends, noses and all, it's onwards); a
 * surface turns only if its normals point in on the whole, so closed shapes are left as they are.
 * Geometry shared between meshes turns only if it points in in all of them.
 */
export function facingOut(cars: THREE.Object3D[]): void {
  const votes = new Map<THREE.BufferGeometry, boolean[]>();
  const toCar = new THREE.Matrix4();
  const nm = new THREE.Matrix3();
  const [p, n] = [new THREE.Vector3(), new THREE.Vector3()];
  for (const car of cars) {
    car.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(car);
    const w = box.max.z - box.min.z;
    const [x0, x1] = [Math.min(box.min.x + w, 0), Math.max(box.max.x - w, 0)];
    const midY = (box.min.y + box.max.y) / 2;
    const fromCar = car.matrixWorld.clone().invert();
    car.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o instanceof THREE.InstancedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (!mats.every((m) => m.side === THREE.DoubleSide)) return;
      const geo = o.geometry as THREE.BufferGeometry;
      const pos = geo.getAttribute('position');
      const nrm = geo.getAttribute('normal');
      if (!pos || !nrm) return;
      toCar.multiplyMatrices(fromCar, o.matrixWorld);
      nm.getNormalMatrix(toCar);
      let sum = 0;
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(toCar);
        n.fromBufferAttribute(nrm, i).applyMatrix3(nm);
        const [ox, oy, oz] = [p.x - THREE.MathUtils.clamp(p.x, x0, x1), p.y - midY, p.z];
        const len = Math.hypot(ox, oy, oz) * n.length();
        if (len > 0) sum += (n.x * ox + n.y * oy + n.z * oz) / len;
      }
      const inward = sum / pos.count < -0.5;
      votes.set(geo, [...(votes.get(geo) ?? []), inward]);
    });
  }
  for (const [geo, v] of votes) if (v.every(Boolean)) turn(geo);
}

/** A geometry's normals reversed and its triangles wound the other way. */
function turn(geo: THREE.BufferGeometry): void {
  const nrm = geo.getAttribute('normal');
  for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, -nrm.getX(i), -nrm.getY(i), -nrm.getZ(i));
  nrm.needsUpdate = true;
  const ix = geo.getIndex();
  if (ix) {
    for (let f = 0; f + 2 < ix.count; f += 3) {
      const b = ix.getX(f + 1);
      ix.setX(f + 1, ix.getX(f + 2));
      ix.setX(f + 2, b);
    }
    ix.needsUpdate = true;
    return;
  }
  // (unindexed: each triangle's second and third corners swapped, all they carry with them)
  for (const a of Object.values(geo.attributes) as THREE.BufferAttribute[]) {
    for (let f = 0; f + 2 < a.count; f += 3)
      for (let k = 0; k < a.itemSize; k++) {
        const b = a.getComponent(f + 1, k);
        a.setComponent(f + 1, k, a.getComponent(f + 2, k));
        a.setComponent(f + 2, k, b);
      }
    a.needsUpdate = true;
  }
}
