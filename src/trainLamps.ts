import * as THREE from 'three';
import { RAIL_TOP } from './railway';
import { trainLamps } from './terrain';
import { train, trainReversed } from './trains/train';

// ---------------------------------------------------------------------------
// The train's lamps lighting the tunnel (see terrain.ts's trainLamps): a white beam from the
// headlights at the leading end, down the track ahead and a little down; a dim red glow from
// the tail lamps at the back, wide and short. No shadows: the train doesn't block them.
// ---------------------------------------------------------------------------

/** The headlights' and tail lamps' heights above the rails' top. */
const HEAD_Y = 1.5;
const TAIL_Y = 1.3;
/** The beam's colour and strength; how far it reaches before fading; how much it points down (radians). */
const BEAM = new THREE.Color(1, 0.94, 0.82).multiplyScalar(4);
const BEAM_DIP = 0.04;
/** The tail lamps' glow. */
const GLOW = new THREE.Color(1, 0.05, 0.03).multiplyScalar(1.5);

const p = new THREE.Vector3();
const d = new THREE.Vector3();

/** Aims the lamps from the train as it stands now (called each frame, after it's placed). */
export function updateTrainLamps(): void {
  const { lampPos, lampDir, lampColor } = trainLamps;
  const back = trainReversed();
  // (the leading vehicle's front and the last's back: each car's +x its front, so driven from the
  // back, the last car's −x end leads and the first car's +x end trails)
  const ends = [
    { car: back ? train.cars.at(-1) : train.cars[0], e: back ? -1 : 1, y: HEAD_Y, dip: BEAM_DIP, color: BEAM },
    { car: back ? train.cars[0] : train.cars.at(-1), e: back ? 1 : -1, y: TAIL_Y, dip: 0, color: GLOW },
  ];
  for (const [i, { car, e, y, dip, color }] of ends.entries()) {
    if (!car?.localBox) {
      lampColor.value[i].setRGB(0, 0, 0);
      continue;
    }
    car.obj.updateMatrixWorld();
    p.set(e > 0 ? car.localBox.max.x : car.localBox.min.x, RAIL_TOP + y, 0).applyMatrix4(car.obj.matrixWorld);
    d.set(e, -dip, 0).transformDirection(car.obj.matrixWorld);
    lampPos.value[i].copy(p);
    lampDir.value[i].copy(d);
    lampColor.value[i].copy(color);
  }
}
