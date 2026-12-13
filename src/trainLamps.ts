import * as THREE from 'three';
import { RAIL_TOP } from './railway';
import { scene } from './scene';
import { train, trainReversed } from './trains/train';

// ---------------------------------------------------------------------------
// The train's lamps as lights: a white beam from its headlights at the leading end, ahead along
// the track and a little down, and a dim red glow back from its tail lamps. Real lights,
// lighting whatever they reach as the sun does, outside as in the tunnel; their strength is fixed,
// so they show most where the daylight is least. Each from one point (the lamps' middle), casting
// no shadows. Always there (dark without a train): adding or removing a light remakes every shader.
// ---------------------------------------------------------------------------

/** The headlights' and tail lamps' heights above the rails' top. */
const HEAD_Y = 1.5;
const TAIL_Y = 1.3;
/** The beam: its strength (candela-like: what it gives a surface facing it 1 m off), half its angle, its soft edge's share, how much it points down (radians). */
const BEAM = { color: 0xfff0d0, intensity: 60, angle: 0.45, penumbra: 0.6, dip: 0.04 };
/** The tail lamps' glow: back from the train's end (never onto it), its strength, half its angle, its soft edge's share, how far it reaches, how much it points down. */
const GLOW = { color: 0xff1a10, intensity: 3, angle: 0.7, penumbra: 0.8, distance: 8, dip: 0.15 };

const head = new THREE.SpotLight(BEAM.color, 0, 0, BEAM.angle, BEAM.penumbra, 2);
const tail = new THREE.SpotLight(GLOW.color, 0, GLOW.distance, GLOW.angle, GLOW.penumbra, 2);
scene.add(head, head.target, tail, tail.target);

const p = new THREE.Vector3();
const d = new THREE.Vector3();

/** Places the lamps at the train as it stands now (called each frame, after it's placed). */
export function updateTrainLamps(): void {
  const back = trainReversed();
  // (the leading vehicle's front and the last's back: each car's +x its front, so driven from the
  // back, the last car's −x end leads and the first car's +x end trails)
  const lead = { car: back ? train.cars.at(-1) : train.cars[0], e: back ? -1 : 1 };
  const trail = { car: back ? train.cars[0] : train.cars.at(-1), e: back ? 1 : -1 };
  head.intensity = 0;
  tail.intensity = 0;
  if (lead.car?.localBox) {
    const { car, e } = lead;
    car.obj.updateMatrixWorld();
    head.position.set(e > 0 ? car.localBox!.max.x : car.localBox!.min.x, RAIL_TOP + HEAD_Y, 0).applyMatrix4(car.obj.matrixWorld);
    d.set(e, -BEAM.dip, 0).transformDirection(car.obj.matrixWorld);
    head.target.position.copy(head.position).addScaledVector(d, 10);
    head.target.updateMatrixWorld();
    head.intensity = BEAM.intensity;
  }
  if (trail.car?.localBox) {
    const { car, e } = trail;
    car.obj.updateMatrixWorld();
    p.set(e > 0 ? car.localBox!.max.x : car.localBox!.min.x, RAIL_TOP + TAIL_Y, 0).applyMatrix4(car.obj.matrixWorld);
    tail.position.copy(p);
    d.set(e, -GLOW.dip, 0).transformDirection(car.obj.matrixWorld);
    tail.target.position.copy(p).addScaledVector(d, 10);
    tail.target.updateMatrixWorld();
    tail.intensity = GLOW.intensity;
  }
}
