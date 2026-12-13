import { setSignStyle } from '../sign';
import { RAIL_TOP, STANDARD_GAUGE } from '../railway';
import { type LocoKind, type RollingStock, stock } from '../stock';
import { state } from '../state';
import type { CoachCar, CoachSpec, CoachType, Lead, TrainEntry, TrainType, UnitCar } from './types';
import { consist, type Consist, setConsist, withConsist } from './consist';
import { CARRIAGE_GAP } from './kit/parts';
import { S423_SPEC, UNIT_GAP, unitLead } from './kit/units';
import { COACH_ROOF, doorCentre } from './kit/carriage';
import { FLANGE_T } from './kit/wheels';
import { lineNeeds } from './needs';
import { DB_LOCO, EC_COACHES, RJ_COACHES, RJ_LOCO } from './liveries';

/** Carriage length: as given, or the train type's default (TRAINS). */
export const stockLength = (s: RollingStock) => s.length ?? TRAINS[s.loco].length;
/** How many carriages: as given, or the train type's default. */
export const stockCarriages = (s: RollingStock) => s.carriages ?? TRAINS[s.loco].carriages ?? 1;
const ecCoaches = () => import('./coaches/coach').then((m) => m.COACHES);
const steam = (spec: 'COMPACT_LOCO' | 'FULL_LOCO') => () =>
  Promise.all([import('./locos/steam'), ecCoaches()]).then(([m, coaches]) => ({ traction: { ...m.STEAM_LOCO, spec: m[spec] }, coaches }));
/**
 * Each type's `performance`: starting acceleration (m/s²) and power per unit mass at the rails
 * (W/kg), for its usual formation in service (the Munich C2: 0–80 km/h in 15 s); starting
 * acceleration, where unknown, from starting tractive effort over mass (Taurus and Railjet, ICE 2,
 * ICE L, steam: estimates). Steam: three quarters of indicated power at the rails; LINT: four fifths
 * of its engines'.
 */
export const TRAINS: Record<LocoKind, TrainEntry> = {
  compact: { length: 9, carriages: 2, brakes: 'steam', performance: { pull: 0.35, power: 2.3 }, topSpeed: 40, platform: 0.76, load: steam('COMPACT_LOCO') },
  full: { length: 19.46, carriages: 2, brakes: 'steam', performance: { pull: 0.35, power: 4.6 }, topSpeed: 100, platform: 0.76, load: steam('FULL_LOCO') },
  taurus: {
    length: 26.4,
    carriages: 2,
    brakes: 'intercity', performance: { pull: 0.6, power: 12.8 }, topSpeed: 230,
    platform: 0.76,
    load: () => Promise.all([import('./locos/taurus'), ecCoaches()]).then(([m, c]) => ({ traction: { ...m.TAURUS_LOCO, livery: DB_LOCO }, coaches: { ...c, livery: EC_COACHES } })),
  },
  railjet: {
    length: 26.5,
    carriages: 2,
    brakes: 'intercity', performance: { pull: 0.7, power: 14.2 }, topSpeed: 230,
    platform: 0.55,
    load: () => Promise.all([import('./locos/taurus'), ecCoaches()]).then(([m, c]) => ({ traction: { ...m.TAURUS_LOCO, livery: RJ_LOCO }, coaches: { ...c, livery: RJ_COACHES, drivingTrailer: true } })),
  },
  s423: { length: 15.46, carriages: 4, brakes: 'regional', performance: { pull: 1.0, power: 19.7 }, topSpeed: 140, platform: 0.95, load: () => import('./units/s423').then((m) => ({ traction: m.S423 })) },
  flirt: { length: 16.5, carriages: 3, brakes: 'regional', performance: { pull: 1.2, power: 17.4 }, topSpeed: 160, platform: 0.76, load: () => import('./units/flirt').then((m) => ({ traction: m.FLIRT })) },
  // The 628.4 (two cars, one 485 kW engine over about 70 t: four fifths of it at the rails; its pull unverified; 120 km/h)
  br628: { length: 23.2, carriages: 2, brakes: 'regional', performance: { pull: 0.5, power: (0.8 * 485e3) / 70.4e3 }, topSpeed: 120, platform: 0.76, load: () => import('./units/br628').then((m) => ({ traction: m.BR_628 })) },
  lint: { length: 23.79, carriages: 2, brakes: 'regional', performance: { pull: 0.6, power: 6.9 }, topSpeed: 120, platform: 0.76, load: () => import('./units/lint').then((m) => ({ traction: m.LINT })) },
  desiro: { length: 24.4, carriages: 3, brakes: 'regional', performance: { pull: 1.1, power: 16.8 }, topSpeed: 160, platform: 0.55, load: () => import('./units/desiro').then((m) => ({ traction: m.DESIRO })) },
  kiss: { length: 26.1, carriages: 4, brakes: 'regional', performance: { pull: 1.0, power: 17.4 }, topSpeed: 200, platform: 0.55, load: () => import('./units/desiro').then((m) => ({ traction: m.KISS })) },
  rjkiss: { length: 26.1, carriages: 4, brakes: 'regional', performance: { pull: 0.9, power: 12.5 }, topSpeed: 200, platform: 0.55, load: () => import('./units/desiro').then((m) => ({ traction: m.RJ_KISS })) },
  allegra: {
    length: 15.3,
    carriages: 3,
    brakes: 'regional', performance: { pull: 1.0, power: 19.0 }, topSpeed: 100,
    platform: 0.35,
    gauge: 1.0,
    sleeper: 1.8,
    keepLeft: true,
    load: () => Promise.all([import('./units/allegra'), import('./coaches/rhb')]).then(([m, c]) => ({ traction: m.ALLEGRA, coaches: { ...c.RHB_COACHES, drivingTrailer: true } })),
  },
  // (one tram per carriage, its sections by its length: see FLEXITY)
  flexity: { length: 27.6, carriages: 1, brakes: 'tram', performance: { pull: 1.0, power: 8.0 }, topSpeed: 70, platform: 0.32, gauge: 1.0, sleeper: 1.8, load: () => import('./units/flexity').then((m) => ({ traction: m.FLEXITY })) },
  // Munich's R2.2 (27.39 m over couplings, 3 × 120 kW, 30.9 t empty, 60 km/h; 1.0 m/s² and the
  // platform height unverified), on grass track; its sections are its carriages
  munichr: { length: 27.394 / 3, carriages: 3, brakes: 'tram', performance: { pull: 1.0, power: 360 / 40 }, topSpeed: 60, platform: 0.3, track: 'grass', load: () => import('./units/munichR').then((m) => ({ traction: m.MUNICH_R })) },
  ubahn: { length: 18.8, carriages: 3, brakes: 'metro', performance: { pull: 1.5, power: 16.0 }, topSpeed: 80, platform: 1.05, signs: 'mvg', load: () => import('./units/ubahn').then((m) => ({ traction: m.UBAHN_C2 })) },
  ubahna: { length: 18.0, carriages: 4, brakes: 'metro', performance: { pull: 1.1, power: 11.0 }, topSpeed: 80, platform: 1.05, signs: 'mvg', load: () => import('./units/ubahn').then((m) => ({ traction: m.UBAHN_A })) },
  // (a car's body 17.676 m and 232 mm to the next; London's standard platform height for tube stock, below its floor)
  tube73: { length: 17.676 + 0.232, carriages: 6, brakes: 'metro', performance: { pull: 1.2, power: 4.1 }, topSpeed: 72, platform: 0.52, signs: 'lu', keepLeft: true, load: () => import('./units/tube73').then((m) => ({ traction: m.TUBE_1973 })) },
  s481: { length: 18.05, carriages: 4, brakes: 'regional', performance: { pull: 1.0, power: 8.5 }, topSpeed: 100, platform: 0.95, load: () => import('./units/s481').then((m) => ({ traction: m.S481 })) },
  ice2: { length: 26.4, carriages: 2, brakes: 'intercity', performance: { pull: 0.49, power: 10.5 }, topSpeed: 280, platform: 0.76, load: () => import('./units/ice2').then((m) => ({ traction: m.ICE2 })) },
  icel: { length: 13.72, carriages: 6, brakes: 'intercity', performance: { pull: 0.68, power: 14.5 }, topSpeed: 230, platform: 0.76, load: () => import('./units/icel').then((m) => ({ traction: m.ICEL })) },
  // The Class 165/1 (three cars, 3 × 261 kW at the engines over about 112 t: four fifths of it at the rails; its weight and pull unverified; 90 mph)
  class165: { length: 23.5, carriages: 3, brakes: 'regional', performance: { pull: 0.8, power: (0.8 * 3 * 261e3) / 112e3 }, topSpeed: 145, platform: 0.915, keepLeft: true, signs: 'gwr', load: () => import('./units/class165').then((m) => ({ traction: m.CLASS_165 })) },
  // The Class 387/1 (four cars, 1.68 MW over about 175 t: its weight unverified; 110 mph)
  class387: { length: 19.7, carriages: 4, brakes: 'regional', performance: { pull: 1.0, power: 1.68e6 / 175e3 }, topSpeed: 177, platform: 0.915, keepLeft: true, signs: 'gwr', load: () => import('./units/class387').then((m) => ({ traction: m.CLASS_387 })) },
  // The Class 180 (five cars, 2,796 kW at the engines over 252.5 t: four fifths of it at the rails; its pull and its platforms' height, Britain's standard, unverified)
  class180: { length: 23.03, carriages: 5, brakes: 'intercity', performance: { pull: 0.6, power: (0.8 * 2796e3) / 252.5e3 }, topSpeed: 201, platform: 0.915, keepLeft: true, load: () => import('./units/class180').then((m) => ({ traction: m.CLASS_180 })) },
  // The Class 800 under the wires (five cars, about 2.6 MW at the rails over 243 t; its pull unverified; its service speed 125 mph)
  class800: { length: 26.0, carriages: 5, brakes: 'intercity', performance: { pull: 0.7, power: 2.6e6 / 243e3 }, topSpeed: 200, platform: 0.915, keepLeft: true, signs: 'gwr', load: () => import('./units/class800').then((m) => ({ traction: m.CLASS_800 })) },
};

const loaded = new Map<LocoKind, TrainType>();
/** Loads a train type's vehicle modules (once each), so deriveStock can use it. */
export async function loadTrainType(kind: LocoKind): Promise<TrainType> {
  let t = loaded.get(kind);
  if (!t) {
    const { load, ...entry } = TRAINS[kind];
    t = { ...entry, ...(await load()) };
    loaded.set(kind, t);
  }
  return t;
}
/** `rest` coaches (front first), the last a driving trailer if the train has one. */
function coachRun(rest: number, coaches: CoachType, L: number): CoachSpec[] {
  const len = coaches.length?.(L) ?? L;
  return Array.from({ length: rest }, (_, i) => ({ len, drivingTrailer: !!coaches.drivingTrailer && i === rest - 1 }));
}

function setLead(l: Lead): void {
  consist.leadWidth = l.width;
  consist.leadLength = l.length;
  consist.leadBogieSpacing = l.bogieSpacing;
  consist.leadBufferSetback = l.bufferSetback;
}

/** Recalculate everything that depends on the rolling stock (its train type loaded first), and make it the current train. */
export function deriveStock(): void {
  installConsist(stockConsist());
}
/** Makes c the current train, facing forwards, the station signs in its network's style. */
export function installConsist(c: Consist): void {
  state.reversed = false;
  setConsist(c);
  setSignStyle(c.type.signs ?? 'db');
}
/** Everything that depends on the rolling stock (its train type loaded first), worked out without making it the current train. */
export function stockConsist(): Consist {
  return withConsist({ unitCars: [] as UnitCar[], coaches: [] as CoachCar[] } as Consist, deriveConsist);
}
/** Fills in the current consist (fresh) for the rolling stock. */
function deriveConsist(): Consist {
  consist.kind = stock.loco;
  const t = loaded.get(consist.kind);
  if (!t) throw new Error(`Train type ${consist.kind} not loaded yet (loadTrainType)`);
  consist.type = t;
  const tr = t.traction;
  consist.loco = tr.vehicle === 'loco' ? tr : undefined;
  consist.unit = tr.vehicle === 'loco' ? undefined : tr;
  consist.powerSupply = tr.powerSupply;
  consist.platformHeight = RAIL_TOP + consist.type.platform;
  const u = consist.unit;
  consist.desiro = u?.desiro;
  consist.gauge = consist.type.gauge ?? STANDARD_GAUGE;
  consist.halfGauge = consist.gauge / 2;
  // (each wheel's tread, the rim beside its flange, centred over its rail)
  consist.wheelZ = consist.halfGauge - FLANGE_T / 2;
  consist.sleeperLen = consist.type.sleeper ?? 2.6;
  const spec = u?.spec ?? S423_SPEC;
  consist.dim = spec.dim;
  consist.roof = u ? { eaves: spec.dim.eaves, rise: spec.dim.roofRise, width: spec.dim.width } : COACH_ROOF;
  consist.cabExtra = spec.cabExtra;
  consist.endBogie = spec.endBogie;
  consist.cabBody = u?.cabBody ? u.cabBody() : consist.cabExtra - consist.dim.nose;
  // The traction's own cars, and coaches for the carriages it leaves
  const n = stockCarriages(stock);
  const L = stockLength(stock);
  const own = tr.form(n, L);
  const coaches = t.coaches ? coachRun(n - own.length, t.coaches, L) : [];
  consist.carriageLen = L;
  consist.carriageDoorX = doorCentre(L);
  if (!u) {
    const loco = consist.loco!;
    const lead = loco.lead(loco);
    setLead(lead);
    const half = lead.length / 2;
    consist.leadGap = 0.82 - lead.bufferSetback; // the carriage stays the same distance from the loco's buffers
    consist.front = half + 0.41 - lead.bufferSetback;
    consist.carriageCount = n;
    consist.carriageOffsets = Array.from({ length: n }, (_, i) => -(half + consist.leadGap + L / 2 + i * (L + CARRIAGE_GAP)));
    consist.coaches = coaches.map((c, i) => ({ ...c, offset: consist.carriageOffsets[i] }));
    consist.lastCarriage = consist.carriageOffsets[n - 1];
    consist.tail = -consist.lastCarriage + L / 2;
    consist.leadAndCarriage = consist.front + half + consist.leadGap + L;
    consist.length = consist.front + consist.tail;
    consist.leadAhead = (consist.tail - consist.front) / 2;
  } else {
    // The train: its cars front first (middle cars `length` long, end cars longer to fit
    // the cab; a one-car unit is a double-ended railcar). Cars within a unit meet at
    // shared bogies (articulated); units meet cab to cab. The front car's centre is 0.
    let x = 0; // front of the current car, measured back from the front of the train
    const centre = (len: number, coupled: boolean) => {
      if (coupled && x > 0) x += u.unitGap ?? UNIT_GAP;
      const c = -(x + len / 2);
      x += len;
      return c;
    };
    // A coupling gap rather than a shared bogie: between units, around hauled coaches, and before the ICE L's end car
    const ownCentres = own.map((c) => centre(c.len, c.cabFront || c.role === 'endCar'));
    const coachCentres = coaches.map((c) => centre(c.len, true));
    const ref = ownCentres[0];
    consist.unitCars = own.map((c, i) => ({ ...c, offset: ownCentres[i] - ref }));
    consist.coaches = coaches.map((c, i) => ({ ...c, offset: coachCentres[i] - ref }));
    const cars = [...consist.unitCars, ...consist.coaches];
    const lens = cars.map((c) => c.len);
    setLead(unitLead(u, consist.unitCars, consist.coaches, t.coaches));
    consist.leadGap = 0;
    consist.front = lens[0] / 2 + 0.35; // the automatic coupler's face
    consist.carriageCount = cars.length;
    consist.carriageOffsets = cars.slice(1).map((c) => c.offset);
    const last = cars[cars.length - 1]; // not n: the ICE 2's power car isn't counted
    consist.lastCarriage = last.offset;
    consist.tail = -last.offset + last.len / 2 + 0.35;
    consist.leadAndCarriage = consist.front + lens[0] / 2 + (lens.length > 1 ? lens[1] : 0);
    consist.length = consist.front + consist.tail;
    consist.leadAhead = (consist.tail - consist.front) / 2;
  }
  consist.needs = lineNeeds(consist);
  return consist;
}
