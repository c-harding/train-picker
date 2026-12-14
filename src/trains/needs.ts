import { BRICK } from '../stationStyles';
import type { DoorAt, LineNeeds } from '../lineNeeds';
import type { EndOutline, Footprint } from '../bodies';
import { type Consist, driverLeanX } from './consist';
import { wireStagger } from './kit/pantograph';
import { TRAIN_WIDTH } from './kit/parts';
import { carriageAxles } from './kit/carriage';
import { bogieInset, unitDoors } from './kit/units';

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
      style: c.unit?.stationStyle ?? BRICK,
      ...doorStops(c),
      driver: { car: 0, x: driverLeanX() },
    },
    clearance: { footprints, ...(c.unit?.bodyGap !== undefined ? { bodyGap: c.unit.bodyGap } : {}) },
  };
}

/** Its passenger doors, front to back, and the rear one of its rearmost car with doors (else that car's centre): each its car (as the footprints) and how far ahead of the car's centre. */
function doorStops(c: Consist): { doors: DoorAt[]; rearDoor: DoorAt } {
  // (a locomotive's coaches behind it)
  const first = c.unit ? c.unitCars.length : 1;
  const cars: { car: number; doors: number[] }[] = [
    ...c.unitCars.map((car, k) => ({ car: k, doors: unitDoors(car) })),
    ...c.coaches.map((car, i) => ({ car: first + i, doors: c.type.coaches!.doors(car) })),
  ];
  // (a unit's car whose sides' doors differ: each door with its side)
  const sided = (car: number, xs: number[]): DoorAt[] => {
    const on = c.unit?.doorsOn;
    const u = car < c.unitCars.length ? c.unitCars[car] : undefined;
    if (!on || !u) return xs.map((x) => ({ car, x }));
    return ([1, -1] as const).flatMap((side) => on(u, side).map((x) => ({ car, x, side }))).sort((a, b) => a.x - b.x);
  };
  const doors = cars.flatMap(({ car, doors }) => sided(car, doors));
  const withDoors = cars.filter((d) => d.doors.length);
  const rear = withDoors[withDoors.length - 1];
  // (a locomotive's train: its last coach's rear door, at its doors' usual place)
  const rearDoor = !c.unit ? { car: c.coaches.length, x: -c.carriageDoorX } : rear ? { car: rear.car, x: rear.doors[0] } : { car: c.unitCars.length + c.coaches.length - 1, x: 0 };
  return { doors, rearDoor };
}

/** The train's vehicles from above. */
function trainFootprints(c: Consist): Footprint[] {
  const coachType = c.type.coaches;
  const coach = (len: number): Omit<Footprint, 'offset'> => {
    const axles = carriageAxles(len).xs;
    const pivot = coachType?.pivot?.(len) ?? (axles.length === 4 ? (axles[0] + axles[1]) / 2 : axles[0]);
    return { len, front: pivot, back: pivot, width: coachType?.width ?? TRAIN_WIDTH };
  };
  // (centres from the train's middle: the cars' offsets are from the front vehicle's centre, leadAhead ahead of it)
  const coaches = c.coaches.map((car): Footprint => ({ offset: car.offset + c.leadAhead, ...coach(car.len) }));
  const u = c.unit;
  if (!u) return [{ offset: c.leadAhead, len: c.leadLength, front: c.leadBogieSpacing / 2, back: c.leadBogieSpacing / 2, width: c.leadWidth }, ...coaches];
  const n = c.unitCars.length + c.coaches.length;
  /**
   * An end's outline: a cab's reaches the car's end, square at the train's ends, else where units are
   * coupled as the type has it (see coupledPlan); any other end's stops half the joint's gap short of
   * it (see unitBody), square or as the type has it (see endPlan).
   */
  const endOutline = (k: number, cab: boolean, front: boolean): EndOutline | undefined => {
    if (cab) return (front ? k === 0 : k === n - 1) ? undefined : (u.coupledPlan?.() ?? u.endPlan?.());
    const g = c.dim.jointGap / 2;
    return (u.endPlan?.() ?? [[0, 0], [0, c.dim.width / 2]]).map(([s, h]): [number, number] => [s + g, h]);
  };
  // (a multiple unit's car without bogies of its own at an end rests on the bogie it shares at the joint)
  const pivot = (car: Consist['unitCars'][number], front: boolean) =>
    car.len / 2 - ((front ? car.cabFront : car.cabRear) || u.ownBogies ? bogieInset(car, front) : 0);
  return [
    ...c.unitCars.map((car, k): Footprint => {
      const plan = u.plan?.(car);
      // (a type placing its own bogies: on the pivots it gives, as the train is placed on them)
      const gear = u.bogies?.(car, () => {});
      const [front, back] = gear ? [gear.front, gear.back] : [pivot(car, true), pivot(car, false)];
      const ends = plan ?? { front: endOutline(k, car.cabFront, true), back: endOutline(k, car.cabRear, false) };
      return { offset: car.offset + c.leadAhead, len: car.len, front, back, width: c.dim.width, ends };
    }),
    ...coaches,
  ];
}
