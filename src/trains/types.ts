import type { StationStyle } from '../stationStyles';
import type { EndOutline } from '../bodies';
import * as THREE from 'three';
import type { BrakeKind } from './brakes';
import type { SideBuffer } from './kit/buffers';
import type { UnitSpec } from './kit/units';
import type { NoseType } from './kit/nose';
import type { DESIRO_ML } from './kit/desiroCar';
import type { Gangway } from './kit/carriage';

export interface Chimney {
  tip: THREE.Object3D;
  beatLength: number;
}
/** A steam locomotive's dimensions (metres; x along the loco, + forwards; heights above the ground). */
export interface LocoSpec {
  half: number; // half the running board's length
  width: number;
  deckBottom: number; // running board
  deckTop: number;
  frameY: number; // red frames between the wheels
  frameH: number;
  beamBottom: number; // buffer beams
  beamTop: number;
  boilerR: number;
  boilerY: number;
  boilerBack: number; // x range of the boiler (it runs back into the cab)
  boilerFront: number;
  smokeboxLen: number;
  saddle: boolean; // a support under the boiler, when it sits clear of the running board
  domeXs: number[];
  domeR: number;
  chimneyX: number;
  chimneyR: number;
  panelFront: number; // side tanks / panels run from here back to the rear
  panelTop: number;
  emblemX: number;
  cabX: number;
  cabL: number;
  cabShoulder: number; // where the cab sides start curving into the roof
  cabTop: number;
  cabWindowW: number;
  driverR: number;
  driverXs: number[];
  mainAxle: number; // the driving axle the connecting rods work on
  crank: number;
  conRod: number;
  carryingR: number;
  carryingXs: number[];
  cylLen: number;
  cylR: number;
}
export type Panto = 'raised' | 'folded' | null;
/** One car of a multiple unit: length, offset from the front car's centre, cabs, and its pantographs. */
export interface UnitCar {
  len: number;
  offset: number;
  cabFront: boolean;
  cabRear: boolean;
  /** Pantograph at the front / rear end of the body, if any. */
  pantoFront: Panto;
  pantoRear: Panto;
  /** (ICE 2, ICE L) Which car of the set: the power car, an intermediate car, the end car or the driving trailer; (a single-ended tram) its rear section. */
  role?: 'power' | 'coach' | 'endCar' | 'drivingTrailer' | 'tramRear';
  /** (Berlin 481) The cab end at the front / rear is a plain shunting end, not a full cab. */
  flatFront?: boolean;
  flatRear?: boolean;
  /** (a low-floor tram) No wheels of its own: carried between its neighbours' ends (see placeTrain). */
  hung?: boolean;
}
/**
 * Railjet bands, on its locomotive and coaches: a bright stripe along the side (RJ_STRIPE_Y),
 * the colour below it down to the body's bottom, a dark stripe along the roof as wide as the
 * windscreen; on the coaches a black surround round the windows.
 */
export interface RailjetBands { stripe: number; below: number; roofStripe: number }
/** A coach livery: its colours, and the heights above the rails of its bands, windows and lettering. */
export interface CoachLivery {
  lower: number; band: number; stripe: number; red: number; under: number;
  /** The roof, the body below the floor, the end door, the lettering, the side windows' glass. */
  roof: number; bodyLower: number; endDoor: number; letters: number; glass: number;
  /** Skirt panels' colour (none if not given); the plug doors' panel below the floor (default the underframe). */
  skirt?: number; doorSkirt?: number;
  /** Doors with step wells below them, the underframe and lower sides stopping either side; else flush plug doors. */
  stepWells?: boolean;
  /** The window band (bottom, top), in `band`; `lower` above it up to the eaves. */
  windowBand: [number, number];
  /** The line along the lower body, in `red`: its centre height and depth. */
  line: { y: number; h: number };
  /** Side windows: the gap between them, their nominal pitch (window + gap), height and centre height. */
  windows: { gap: number; pitch: number; h: number; y: number };
  /** The side lettering's centre height. */
  letterY: number;
  /** A skirt panel between the bogies too, not just at the ends. */
  midSkirt?: boolean;
  /** Coaches short-coupled to one another without buffers: only the set's outer ends have them. */
  shortCoupled?: boolean;
  bands?: RailjetBands;
}
/** The electric locomotive's livery: body, dark (solebar band, roof); light side glass, a silver skirt panel and Railjet bands if given. */
export interface LocoLivery { body: number; dark: number; sideGlass?: number; skirt?: number; bands?: RailjetBands }

export interface Car {
  obj: THREE.Group;
  /** (a driving trailer) Its cab side window's length, which the locomotive's match. */
  cabWindowLen?: number;
  /** (a coupled nose) Its coupler's head: how far in from the car's end, and its height. */
  coupler?: { back: number; y: number };
  /** The car's extent in its own frame (for keeping the camera out of it). */
  localBox?: THREE.Box3;
  offset: number; // along the track from the lead vehicle's centre (negative: behind)
  wheels: THREE.Object3D[];
  rods: Rod[];
  /** Locomotive only: piston, crosshead and connecting rod on each side. */
  drive?: Drive[];
  /**
   * Half the distance between the points that carry the body on the track: its
   * bogie centres (for the locomotive, the ends of its fixed driving wheelbase).
   * The body spans between them, so on a curve its middle sits inside the track.
   */
  pivot: number;
  /** Optional asymmetric pivots (front / back of centre), e.g. the 423's end cars. */
  pivotFront?: number;
  pivotBack?: number;
  /** Its sprung front buffers, pushed in by the vehicle ahead's rear ones (placeTrain). */
  buffers?: SideBuffer[];
  rearBuffers?: SideBuffer[];
  /** Where its smoke rises from (a steam locomotive's chimney), and the distance travelled per exhaust beat. */
  smokeFrom?: Chimney[];
}

export interface Drive {
  side: number;
  phase: number; // crank angle offset of this side (matches its coupling rod)
  axleX: number; // the driving axle the connecting rod works on
  axleY: number;
  radius: number; // driving wheel radius (sets how fast the cranks turn)
  crank: number;
  conRod: number;
  cylinderBack: number;
  crosshead: THREE.Object3D;
  pistonRod: THREE.Object3D;
  conRodMesh: THREE.Object3D;
}

export interface Rod {
  mesh: THREE.Mesh;
  phase: number; // crank angle offset for this side
  midX: number;
  z: number;
  y: number; // axle height
  radius: number; // wheel radius
  crank: number;
}

/** A multiple unit's car before it's placed in the train. */
export type CarSpec = Omit<UnitCar, 'offset'>;
/**
 * What the line must provide for a train's traction: an overhead line, a third rail (contact on its
 * underside, as in Munich and Berlin), London's four rails (a positive rail beside the track and a
 * negative one in its middle, both contact on top), or nothing (steam, diesel).
 */
export type PowerSupply = 'overhead' | 'thirdRail' | 'fourRail' | null;
interface TractionBase {
  /** What the line must provide for it. */
  powerSupply: PowerSupply;
  /**
   * (not a steam loco's, which has its cab's side) Where the driver leans out at a station: the
   * middle of the driver's door's window, or with none there of the cab's side window, this far
   * behind the tip (default 1.4 m).
   */
  driverWindow?: () => number;
  /** Its own cars for n carriages L long (front first): as many of the n as it takes, leaving the rest to the coaches. */
  form: (n: number, L: number) => CarSpec[];
}
/**
 * The lead vehicle's measurements (metres): body width, body length (buffers aside), the
 * distance between its bogie centres (a steam locomotive's outer driving axles), and how far
 * its buffers are set back from the classic coaches' (ELECTRIC_BUFFER_SHORTEN).
 */
export interface Lead { width: number; length: number; bogieSpacing: number; bufferSetback: number }
/** A locomotive; `build` gets the driving trailer's cab side window length, for its own to match. */
export interface LocoType extends TractionBase {
  vehicle: 'loco';
  build: (cabWindowLen?: number) => Car;
  lead: (loco: LocoType) => Lead;
  /** A steam locomotive's dimensions. */
  spec?: LocoSpec;
  /** An electric locomotive's livery (default DB's). */
  livery?: LocoLivery;
}
/** A multiple unit (or a set built like one: the ICEs). */
export interface UnitType extends TractionBase {
  /** Optional: any traction without `vehicle: 'loco'` is a multiple unit. */
  vehicle?: 'unit';
  /** Its cab nose (buildNose). */
  nose: NoseType;
  /** Body, cab length and cab bogie. */
  spec: UnitSpec;
  /** Pantographs on car i of an m-car unit (front, rear). */
  pantos?: (i: number, m: number) => [Panto, Panto];
  /** Its pantographs' heads' overall width, where not the usual (see STRIP). */
  pantoWidth?: number;
  /** Length of body behind each nose that belongs to the cab (default: the cab's extra length less the nose). */
  cabBody?: () => number;
  /** The Desiro ML's car and nose code, with these measurements. */
  desiro?: typeof DESIRO_ML;
  /** Every car on its own two bogies, not sharing them at the joints. */
  ownBogies?: boolean;
  /** A cab bogie's wheelbase (default 2.2). */
  endWheelbase?: number;
  /** Two-car units with a shunting end instead of a second cab (paired off so the train's ends are cabs). */
  shuntingEnds?: boolean;
  /** Units with a cab at one end only, the other a plain car end (no cab), coupled back to back in pairs; a unit left over has a cab at each end. */
  pairedUnits?: boolean;
  /** Gap between coupled units, and before a hauled coach (default UNIT_GAP). */
  unitGap?: number;
  /** As endPlan, for a cab's end where units are coupled, if those ends differ (as cut-off noses do). */
  coupledPlan?: () => EndOutline;
  /**
   * A car end's outline in plan where it meets the next car, if not square (every such end alike;
   * see EndOutline). Set back at the corners, the cars' ends clear each other round tighter curves.
   */
  endPlan?: () => EndOutline;
  build: (c: UnitCar, index: number) => Car;
  doors?: (c: DoorCar) => number[];
  /** (where a car's two sides' doors differ) Those of its doors on its +z side (1, its right, facing ahead) or −z side (−1): `doors` lists both sides'. */
  doorsOn?: (c: DoorCar, side: 1 | -1) => number[];
  /** A bogie's centre in from the car's end (default the type's endBogie). */
  inset?: (c: CarEnds, front: boolean) => number;
  /** Whether a car runs on single axles rather than bogies; without leaf springs over them. */
  single?: (c: CarEnds) => boolean;
  plainAxles?: boolean;
  /** A car's own bogies placed with bogie(x), and its pivots in from the front and back; null for the usual ones. */
  bogies?: (c: UnitCar, bogie: (x: number) => void) => { front: number; back: number } | null;
  /** The side windows' glass (colour, metalness; default BAND_GLASS's). */
  glass?: [number, number];
  /** The bellows' bottom and top heights between cars (default from the body's bottom to the eaves). */
  joint?: () => [number, number];
  /** Drawbars between cars. */
  drawbars?: (cars: Car[]) => Drawbar[];
  /** Cars within a unit short-coupled, with no way through between them: no bellows. */
  shortCoupled?: boolean;
  /** The bellows' colour between cars (default near-black rubber). */
  jointColor?: number;
  /** The body's half-width at height y, if its sides curve in towards the top and bottom (the bellows follow it). */
  halfWidth?: (y: number) => number;
  /** Its stations are tram stops (see tramStop.ts): a road surface between the platforms, their ramps down to the rails' tops, crossings beyond. */
  tramStops?: boolean;
  /** How its stations' buildings are built (default BRICK: see stationStyles). */
  stationStyle?: StationStyle;
  /** (with tramStops) A railing down the middle between its stops' tracks, from one crossing to the other (see STOP_BARRIER). */
  stopBarrier?: boolean;
  /** How far in from the body's sides (halfWidth) the bellows' widest folds stand (default 0.1: their ends meeting the body inside its edge). */
  jointInset?: number;
  /** (a body narrowing towards its ends) A car's ends' outlines in plan, for the track's clearances (see EndOutline). */
  plan?: (c: UnitCar) => { front: EndOutline; back: EndOutline };
  /** The gap left between two of it passing on neighbouring tracks (default by gauge: see layout's bodyGap). */
  bodyGap?: number;
  /** Single-ended: a cab at its front only, so it can't be driven back the other way. */
  singleEnded?: boolean;
  /** Its doors are on one side only (its right): two tracks then have no double crossover, as it couldn't serve the platforms beyond. */
  singleSided?: boolean;
  /** The driver's eye height above the rails' top (default 2.7 m: a floor about 1.2 m up). */
  driverEye?: number;
  /**
   * Where the driver's eye is in plan (default on the middle, a little ahead of the tip): how far
   * behind the tip, and how far off the middle (on the platform's side, as on a steam loco's footplate).
   */
  driverSeat?: { back: number; side: number };
  /** Gangway surrounds on its cars' ends, as the coaches have (see addGangwaySurround), joined smoothly in place of bellows. */
  gangway?: Gangway;
  /** A single axle under each gangway between cars (not the power car's): its frame colour. */
  gangwayAxles?: number;
}
/** What hauls a train, or forms its front cars. */
type Traction = LocoType | UnitType;
/** A hauled coach as placed in the train: its length, its centre's offset, and whether it's the driving trailer (its cab at the rear). */
export interface CoachCar { len: number; offset: number; drivingTrailer: boolean }
export type CoachSpec = Omit<CoachCar, 'offset'>;
/** The coaches behind the traction. */
export interface CoachType {
  /** Builds coach `index` (the first behind the traction 0). */
  build: (c: CoachCar, index: number) => Car;
  /** Its passenger door centres (local x), rear first. */
  doors: (c: CoachCar) => number[];
  /** Livery (default the classic coaches'). */
  livery?: CoachLivery;
  /** Coach length for a carriage length L (default L). */
  length?: (L: number) => number;
  /** The last coach a driving trailer. */
  drivingTrailer?: boolean;
  /** (behind a multiple unit) Half the distance between a coach's bogie centres, given its length. */
  pivot?: (len: number) => number;
  /** Body width (default TRAIN_WIDTH). */
  width?: number;
  /** (behind a multiple unit) The outline (across, height) of the bellows between two coaches. */
  gangway?: () => [number, number][];
}
/** A train type's vehicles: what hauls it or forms its front cars, and the coaches making up the carriages the traction leaves. */
interface TrainVehicles {
  traction: Traction;
  coaches?: CoachType;
}
/** One train type: everything that differs between them. */
export interface TrainType extends TrainVehicles {
  /** Default carriage (or car) length. */
  length: number;
  /** Default number of carriages (or cars): a usual formation (1 if not given). */
  carriages?: number;
  /** Top speed in service (km/h), for driving it. */
  topSpeed: number;
  /** Platform height above the rails (rounded to 5 cm). */
  platform: number;
  /** The station boards' style (default DB's). */
  signs?: 'mvg' | 'lu' | 'gwr';
  /** Whether it keeps left on double track (London's, Switzerland's), running round the loop on the outer track (the inner, ?reverse). */
  keepLeft?: boolean;
  /** Track gauge and sleeper length, if not standard. */
  gauge?: number;
  sleeper?: number;
  /** How hard it brakes: its kind of train's rates (see brakes.ts). */
  brakes: BrakeKind;
  /** Its track: grass track (the ground level with the rails, grooved rails all over: Munich's trams'), if not on sleepers. */
  track?: 'grass';
  /** (driving) Its starting acceleration (m/s²) and its power per unit mass (W/kg, at the rails), as its usual formation's; default a rough pair by kind (see drive.ts). */
  performance?: { pull: number; power: number };
}
/** A train type as the registry lists it: its vehicles' modules loaded on demand. */
export interface TrainEntry extends Omit<TrainType, keyof TrainVehicles> {
  load: () => Promise<TrainVehicles>;
}

/** What a car's door layout depends on. */
export type DoorCar = { len: number; cabFront: boolean; cabRear: boolean; role?: UnitCar['role'] };

export type CarEnds = { len: number; cabFront: boolean; cabRear: boolean };

/**
 * (U-Bahn A-class) The short drawbar between a unit's two cars: one straight bar from a
 * pivot under one car's end to a pivot under the other's, so on a curve it cuts the
 * corner rather than kinking. Placed every frame.
 */
export type Drawbar = { mesh: THREE.Mesh; k: number; inA: number; inB: number; y: number };
