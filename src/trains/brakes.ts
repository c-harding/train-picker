import { weather, type Weather } from '../weather';

/**
 * How hard trains brake (m/s², real decelerations: driving runs them QUICKER, see drive.ts), by
 * kind of train; full service braking and the emergency brake, each at speed v (m/s).
 *
 * - tram: service 1.2–1.3; emergency at least the tram rules' mean decelerations, rising with speed
 *   (its build-up weighing less), with magnetic track brakes, which press on the rail and need no grip
 * - metro: the Munich C2's service rate, London's S stock's emergency one
 * - regional: as the classes 423 and 430 (about 0.9 service, 1.0 emergency)
 * - intercity (locomotive-hauled and high-speed): falling at speed, as friction and grip do; for
 *   250 km/h trains' stopping distances (unverified estimates)
 * - steam: early vacuum and air brakes (estimates, the weakest figures)
 */
export type BrakeKind = 'tram' | 'metro' | 'regional' | 'intercity' | 'steam';

/** BOStrab Anlage 2, Table 2: a street tram's least mean emergency deceleration from each speed (km/h, m/s²). */
const BOSTRAB_EMERGENCY: [number, number][] = [[20, 1.71], [30, 2.04], [40, 2.29], [50, 2.47], [60, 2.57], [70, 2.73]];
/** (a tram) How much of its emergency braking is its friction brakes', limited by grip like any (the rest the magnetic track brakes'). */
const TRAM_FRICTION = 1.25;

/** Interpolated in a table of (x, y), held level beyond its ends. */
function lerpTable(t: [number, number][], x: number): number {
  if (x <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) if (x <= t[i][0]) return t[i - 1][1] + ((t[i][1] - t[i - 1][1]) * (x - t[i - 1][0])) / (t[i][0] - t[i - 1][0]);
  return t[t.length - 1][1];
}

/** An intercity train's braking against its rate below 100 km/h: down to 0.85/1.1 of it by 280 km/h. */
const highSpeedFactor = (kmh: number) => lerpTable([[100, 1], [280, 0.85 / 1.1]], kmh);

/** Each kind's rates (before grip): full service and emergency at speed v, and how much of the emergency's needs no grip. */
const RATES: Record<BrakeKind, (kmh: number) => { service: number; emergency: number; gripless: number }> = {
  tram: (kmh) => {
    const emergency = lerpTable(BOSTRAB_EMERGENCY, kmh);
    return { service: TRAM_FRICTION, emergency, gripless: emergency - TRAM_FRICTION };
  },
  metro: () => ({ service: 1.15, emergency: 1.4, gripless: 0 }),
  regional: () => ({ service: 0.9, emergency: 1.0, gripless: 0 }),
  intercity: (kmh) => ({ service: 0.8 * highSpeedFactor(kmh), emergency: 1.1 * highSpeedFactor(kmh), gripless: 0 }),
  steam: () => ({ service: 0.4, emergency: 0.65, gripless: 0 }),
};

/**
 * Grip between wheel and rail (the most braking it allows, as a share of g) in each weather: dry,
 * wet, and snow (typical figures, unverified). Dry and wet it stays clear of every train's brakes;
 * in snow it holds them back.
 */
const GRIP: Record<Weather, number> = { clear: 0.25, dusk: 0.25, rain: 0.15, snow: 0.09 };
const G = 9.81;

/** Deceleration (m/s², real) braking at `level` (0–1 of full service, or 'emergency'), at speed v (m/s), in the current weather. */
export function brakeRate(kind: BrakeKind, level: number | 'emergency', v: number): number {
  const { service, emergency, gripless } = RATES[kind](Math.abs(v) * 3.6);
  const grip = GRIP[weather] * G;
  if (level === 'emergency') return Math.min(emergency - gripless, grip) + gripless;
  return Math.min(level * service, grip);
}
