import type { Footprint, LineNeeds } from '../lineNeeds';
import { type Consist, driverLeanX } from './consist';
import { wireStagger } from './kit/pantograph';
import { CARRIAGE_GAP, TRAIN_WIDTH } from './kit/parts';
import { carriageAxles } from './kit/carriage';
import { bogieInset, UNIT_GAP, unitDoors } from './kit/units';

/** What the line has to give the train c (see LineNeeds). */
export function lineNeeds(c: Consist): LineNeeds {
  const footprints = trainFootprints(c);
  return {
    track: { gauge: c.gauge, sleeperLen: c.sleeperLen, grass: c.type.track === 'grass' },
    power: { kind: c.powerSupply, stagger: wireStagger() },
    section: { width: c.dim.width, eaves: c.dim.eaves, roofRise: c.dim.roofRise },
    leadWidth: c.leadWidth,
    keepLeft: !!c.type.keepLeft,
    stations: {
      length: c.length,
      gapBetween: c.leadAndCarriage,
      tramStops: !!c.unit?.tramStops,
      singleSided: !!c.unit?.singleSided,
      stopBarrier: !!c.unit?.stopBarrier,
      height: c.type.platform,
      doors: doorStops(c),
      rearDoor: c.rearDoor,
      driver: c.leadAhead + driverLeanX(),
    },
    clearance: { footprints, minRadius: minRadius(c), ...(c.unit?.bodyGap !== undefined ? { bodyGap: c.unit.bodyGap } : {}) },
  };
}

/** Where every passenger door stops, along the track from the platform's middle (forward positive). */
function doorStops(c: Consist): number[] {
  const at = (offset: number, doors: number[]) => doors.map((d) => c.leadAhead + offset + d);
  return [...c.unitCars.flatMap((car) => at(car.offset, unitDoors(car))), ...c.coaches.flatMap((car) => at(car.offset, c.type.coaches!.doors(car)))];
}

/** The train's vehicles from above. */
function trainFootprints(c: Consist): Footprint[] {
  const coachType = c.type.coaches;
  const coach = (len: number): Footprint => {
    const axles = carriageAxles(len).xs;
    const pivot = coachType?.pivot?.(len) ?? (axles.length === 4 ? (axles[0] + axles[1]) / 2 : axles[0]);
    return { len, front: pivot, back: pivot, width: coachType?.width ?? TRAIN_WIDTH };
  };
  const coaches = c.coaches.map((car) => coach(car.len));
  const u = c.unit;
  if (!u) return [{ len: c.leadLength, front: c.leadBogieSpacing / 2, back: c.leadBogieSpacing / 2, width: c.leadWidth }, ...coaches];
  // (a multiple unit's car without bogies of its own at an end rests on the bogie it shares at the joint)
  const pivot = (car: Consist['unitCars'][number], front: boolean) =>
    car.len / 2 - ((front ? car.cabFront : car.cabRear) || u.ownBogies ? bogieInset(car, front) : 0);
  return [
    ...c.unitCars.map((car): Footprint => {
      const plan = u.plan?.(car);
      // (a type placing its own bogies: on the pivots it gives, as the train is placed on them)
      const gear = u.bogies?.(car, () => {});
      const [front, back] = gear ? [gear.front, gear.back] : [pivot(car, true), pivot(car, false)];
      return { len: car.len, front, back, width: c.dim.width, ...(plan ? { narrower: plan.narrower, beyond: plan.beyond } : {}) };
    }),
    ...coaches,
  ];
}

/**
 * Smallest ring the train can run round without neighbouring vehicles' inside
 * corners meeting: their swing (half-width × centre distance / radius) must stay
 * 0.1 m short of the gap between them. Ends set back towards their corners (a unit's
 * endPlan) have that much more room there, both ends facing each other alike.
 */
function minRadius(c: Consist): number {
  const swingRadius = (halfW: number, centreDist: number, gap: number) => (halfW * centreDist) / (gap - 0.1);
  // (a unit's bodies as far apart at the joints as its type has them: within a unit, and between units)
  if (c.unit) {
    const len = Math.max(...[...c.unitCars, ...c.coaches].map((car) => car.len));
    const ends = c.unit.endPlan?.() ?? [[0, c.leadWidth / 2]];
    const coupled = c.unit.coupledPlan?.() ?? ends;
    const unitGap = c.unit.unitGap ?? UNIT_GAP;
    return Math.max(18.45, ...ends.map(([back, halfW]) => swingRadius(halfW, len, c.dim.jointGap + 2 * back)), ...coupled.map(([back, halfW]) => swingRadius(halfW, len, unitGap + 2 * back)));
  }
  let r = Math.max(18.45, swingRadius(Math.max(c.leadWidth, TRAIN_WIDTH) / 2, c.leadLength / 2 + c.leadGap + c.carriageLen / 2, c.leadGap));
  if (c.carriageCount > 1) r = Math.max(r, swingRadius(TRAIN_WIDTH / 2, c.carriageLen + CARRIAGE_GAP, CARRIAGE_GAP));
  return r;
}
