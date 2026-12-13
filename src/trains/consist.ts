import type { LineNeeds } from '../lineNeeds';
import { RAIL_TOP } from '../railway';
import type { LocoKind } from '../stock';
import type { CoachCar, LocoType, PowerSupply, TrainType, UnitCar, UnitType } from './types';
import type { UnitSpec } from './kit/units';
import type { DESIRO_ML } from './kit/desiroCar';

/**
 * The driver's view in the lead vehicle's frame (+x forward, +z right): seated at (x0, z0) and
 * height `eye`, `r` ahead of a pivot in the cab, and leant out `r` to the pivot's right, beside the body.
 * Steam looks through the cab's right front window; otherwise the pivot is 1.4 m behind the nose tip.
 */
/**
 * The driver's eye, along the front vehicle from its centre (forward positive) and across it: seated
 * (x0, z0), and leaning out at a station, beside the body at the side window (xLean, zOut).
 */
export function driverPose(): { x0: number; z0: number; xLean: number; zOut: number; eye: number } {
  const zOut = consist.leadWidth / 2 + 0.35; // head out beside the body
  const steam = consist.loco?.spec;
  if (steam) {
    // (leaning out of the cab's side as far behind the seat as it's in from the side)
    const z0 = steam.width / 2 - 0.5 + 0.22;
    const x0 = steam.cabX + steam.cabL / 2 + 0.05;
    return { x0, z0, xLean: x0 - (zOut - z0), zOut, eye: steam.cabShoulder - 0.164 + 0.15 };
  }
  const tip = consist.leadLength / 2;
  const eye = RAIL_TOP + (consist.unit?.driverEye ?? 2.7);
  const xLean = tip - ((consist.unit ?? consist.loco)?.driverWindow?.() ?? 1.4);
  // (in a seat off the middle, or on it a little ahead of the tip)
  const seat = consist.unit?.driverSeat;
  if (seat) return { x0: tip - seat.back, z0: seat.side, xLean, zOut, eye };
  return { x0: tip - 1.4 + zOut, z0: 0, xLean, zOut, eye };
}

/** Where the driver leans out of the side window, along the front vehicle from its centre (forward positive). */
export function driverLeanX(): number {
  return driverPose().xLean;
}

/** How far ahead of the front vehicle's centre the driver's eye ever is: seated, or leaning out if that's further forward. */
export function driverEyeX(): number {
  const { x0, xLean } = driverPose();
  return Math.max(x0, xLean);
}

/** The current train: its type and everything deriveStock derives from its stock. */
export interface Consist {
  kind: LocoKind;
  type: TrainType;
  /** Its traction: a locomotive or a multiple unit (the other undefined). */
  loco: LocoType | undefined;
  unit: UnitType | undefined;
  /** What the line must provide: its traction vehicle's power supply. */
  powerSupply: PowerSupply;
  /** The platform's top: the train type's platform height above the rail top. */
  platformHeight: number;
  /** The Desiro ML family's measurements, for a train built as one. */
  desiro: typeof DESIRO_ML | undefined;
  gauge: number;
  halfGauge: number;
  /** The wheels' centre plane, following the gauge. */
  wheelZ: number;
  /** Sleeper length: a German B70 concrete sleeper, or a metre-gauge one. */
  sleeperLen: number;
  /** A multiple unit's body (UnitSpec), its cab's extra length and cab bogie (a locomotive-hauled train: the 423's). */
  dim: UnitSpec['dim'];
  /** The cars' roof arch: where it begins, how far it rises, how wide it is (a multiple unit's body, else the coaches'). */
  roof: { eaves: number; rise: number; width: number };
  cabExtra: number;
  endBogie: number;
  /** Length of body behind each nose that belongs to the cab (where the driver's door is). */
  cabBody: number;
  /** A multiple unit's cars, front to back (none behind a locomotive). */
  unitCars: UnitCar[];
  /** The hauled coaches, front to back. */
  coaches: CoachCar[];
  /** The lead vehicle's measurements (Lead): the locomotive, or a multiple unit's front car. */
  leadWidth: number;
  leadLength: number;
  leadBogieSpacing: number;
  leadBufferSetback: number;
  /** Locomotive body to first carriage, room for its buffers (0 for a multiple unit). */
  leadGap: number;
  /** The front buffers' (or coupler's) face, ahead of the lead vehicle's centre. */
  front: number;
  /** Carriage length in metres: ?length= (6–30), or the train's default (TRAINS). */
  carriageLen: number;
  carriageCount: number;
  /** Carriage centres, relative to the lead vehicle's centre (negative: behind). */
  carriageOffsets: number[];
  lastCarriage: number;
  tail: number;
  /** Length of the lead vehicle plus one carriage: the clear track between stations, whatever the train. */
  leadAndCarriage: number;
  /** Carriage doors sit this far from the carriage centre. */
  carriageDoorX: number;
  length: number;
  /** How far the lead vehicle's centre sits ahead of the train's midpoint. */
  leadAhead: number;
  /** What the line has to give it (see LineNeeds). */
  needs: LineNeeds;
}
export let consist!: Consist;
/** Whether the multiple unit's car `index` is the train's last vehicle: its last car, with no coaches behind. */
export const lastOfTrain = (index: number) => index === consist.unitCars.length - 1 && !consist.coaches.length;
export function setConsist(v: typeof consist): void {
  consist = v;
}
/** f's result with c the current train while it runs (for working on a train not yet shown). */
export function withConsist<T>(c: Consist, f: () => T): T {
  const before = consist;
  consist = c;
  try {
    return f();
  } finally {
    consist = before;
  }
}
