import * as THREE from 'three';
import { bisect, box, mat, mesh } from './util';
import { FLANGEWAY, RAIL_H, RAIL_W, RAIL_Y } from './railway';
import { halfGauge, trainOnLine } from './lineNeeds';
import { state } from './state';
import { STILL } from './scene';
import { grassTrack, JUNCTION_LINK, runTrack } from './layout';
import { DEBUG } from './debug';
import { type JunctionRail } from './junction';
import { redRoute } from './redRails';

type V = [number, number];

// ---------------------------------------------------------------------------
// Switches: blades, stretcher gear and point motors, and how each switch is set.
// ---------------------------------------------------------------------------

/** (a railway's) How far the toe of an open blade stands off from its stock rail. */
const RAIL_THROW = 0.226;
/** (grass track) The most a tram's blade toe opens: half as much again as a flangeway. */
const TRAM_THROW = 1.5 * FLANGEWAY;

/** How far from its toe a switch's stretcher bar and point motor are. */
export const BAR_FROM_TOE = 0.718;
/** A point motor's depth (across the track), and how far beyond the rail its middle usually stands. */
export const MOTOR_D = 0.718;
export const MOTOR_REACH = 1.538;

/**
 * A switch blade along rail r (heel to toe, as it lies closed), pivoting at its heel; open, its
 * toe swings its throw to r's flange side. Its running edge is r's; its back follows the inside
 * face of its stock rail (the other route's rail it lies against), so it tapers to nothing at the
 * toe and lies flush against it, never more than a rail's width. With `opens` (the toe's throw), its
 * back is cut away from the stock rail instead wherever that throw, turning it about its heel, would
 * leave less than a flangeway beside the stock rail (so a short blade needs only a small throw).
 */
function bladeOutline(r: JunctionRail, stock: JunctionRail, path: V[], opens?: number): V[] {
  const face = (q: JunctionRail, x: number) => q.z(x) + (q.flange * RAIL_W) / 2;
  // (each point's distance along from the heel, path[0])
  const along = path.map((_, i) => path.slice(1, i + 1).reduce((l, p, j) => l + Math.hypot(p[0] - path[j][0], p[1] - path[j][1]), 0));
  const len = along[along.length - 1];
  const edges = path.map(([x, z], i): [V, V] => {
    const [q, o] = [path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)]];
    // (the unit normal towards +z)
    const l = Math.hypot(q[0] - o[0], q[1] - o[1]) * Math.sign(q[0] - o[0]);
    const [nx, nz] = [-(q[1] - o[1]) / l, (q[0] - o[0]) / l];
    // (opened, a point d from the heel moves opens·d/len off the stock rail: the rest of a flangeway it keeps back when closed)
    const keep = opens === undefined ? 0 : Math.max(0, FLANGEWAY - (opens * along[i]) / len);
    const w = THREE.MathUtils.clamp((face(stock, x) - face(r, x)) * -r.flange - keep, 0, RAIL_W);
    const at = (off: number): V => [x + nx * off, z + nz * off];
    return [at((r.flange * RAIL_W) / 2), at(r.flange * (RAIL_W / 2 - w))];
  });
  return [...edges.map((e) => e[0]), ...edges.map((e) => e[1]).reverse()];
}

function makeBlade(path: V[], outline: V[], open: V, material: THREE.Material, throwBy = RAIL_THROW): Blade {
  const [hx, hz] = path[0];
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x - hx, z - hz)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: RAIL_H, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, RAIL_H / 2, 0);
  const pivot = new THREE.Group();
  pivot.position.set(hx, RAIL_Y, hz);
  pivot.add(mesh(geo, material));
  // (turning by +yaw moves the toe, at (tx, tz) from the heel, by (tz, −tx) per radian)
  const [tx, tz] = [path[path.length - 1][0] - hx, path[path.length - 1][1] - hz];
  const len = path.slice(1).reduce((l, p, i) => l + Math.hypot(p[0] - path[i][0], p[1] - path[i][1]), 0);
  const sign = Math.sign(tz * open[0] - tx * open[1]) || 1;
  return { pivot, closedYaw: 0, openYaw: (sign * throwBy) / len };
}

/**
 * (grass track) The least throw that swings a blade's whole outline (turned about its heel, see
 * makeBlade) clear of the flanges' way beside its stock rail: every point of it at least a
 * flangeway out from the stock rail's face, or still behind it; found by halving, and `spare` more.
 */
function leastThrow(path: V[], outline: V[], open: V, stock: JunctionRail, spare: number, most: number): number {
  const [hx, hz] = path[0];
  const [tx, tz] = [path[path.length - 1][0] - hx, path[path.length - 1][1] - hz];
  const len = path.slice(1).reduce((l, p, i) => l + Math.hypot(p[0] - path[i][0], p[1] - path[i][1]), 0);
  const sign = Math.sign(tz * open[0] - tx * open[1]) || 1;
  const face = (x: number) => stock.z(x) + (stock.flange * RAIL_W) / 2;
  const clear = (t: number) => {
    const yaw = (sign * t) / len;
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    return outline.every(([x, z]) => {
      // (turning by +yaw: as three.js turns about y)
      const [dx, dz] = [x - hx, z - hz];
      const [px, pz] = [hx + dx * c + dz * s, hz - dx * s + dz * c];
      if (px < stock.x0 || px > stock.x1) return true;
      const o = (pz - face(px)) * stock.flange;
      return o >= FLANGEWAY - 1e-4 || o <= -RAIL_W + 1e-4;
    });
  };
  if (!clear(most)) return most;
  return Math.min(most, bisect(0, most, (yaw) => !clear(yaw))[1] + spare);
}

/**
 * The plan of everything a blade sweeps through between closed and open (its yaw turned by openYaw
 * about its heel): from its back as it lies closed, against the stock rail, to its running edge
 * swung open (its outline: the running edge heel to toe, then the back toe to heel).
 */
function bladeSweep(path: V[], outline: V[], openYaw: number): V[][] {
  const [hx, hz] = path[0];
  const [c, s] = [Math.cos(openYaw), Math.sin(openYaw)];
  const open = ([x, z]: V): V => [hx + (x - hx) * c + (z - hz) * s, hz - (x - hx) * s + (z - hz) * c];
  const n = path.length;
  return [[...outline.slice(n).reverse(), ...outline.slice(0, n).map(open).reverse()]];
}

interface Blade {
  pivot: THREE.Group;
  closedYaw: number;
  /** Extra yaw that swings the toe away from its stock rail. */
  openYaw: number;
}

interface Points {
  a: Blade; // the straight route's blade
  b: Blade; // the diverging route's
  bar: THREE.Mesh; // stretcher bar tying the blades together
  rod: THREE.Mesh; // drive rod from the point motor
  /** Where the drive rod's middle is across the track, from its centre (in the stretcher gear's frame). */
  rodAt: number;
  /** Which way (±z) blade a's toe swings open. */
  aOpen: 1 | -1;
  bladeLen: number;
  /** How far its blades' toes swing. */
  throwBy: number;
  /** 0 = set for the straight route, 1 = for the diverging one. */
  k: number;
  /** (?debug=red-rail) Each route's red rails along the blades, shown once the points are set for it. */
  red: [THREE.Object3D, THREE.Object3D] | null;
}

/** The layout's switches, by where they are (see buildJunction). */
export type SwitchId = 'main' | 'mirror' | 'main2' | 'slipLead' | 'slipRing' | 'slip2Ring' | 'slip2Lead' | 'mirrorRing' | 'xoLead' | 'xoLead2';
/**
 * Every switch in the layout: its points, the setting it rests at (the train's follows the
 * train), any setting picked by clicking its motor while the train stands (until the next trip),
 * and the motor; and the switches thrown with it (the slips' four go together), if any.
 */
interface Switch {
  id: SwitchId;
  points: Points;
  rest: () => number;
  picked: number | null;
  motor: THREE.Mesh;
  gang: Switch[] | null;
}
let layoutSwitches: Switch[] = [];
/** Which way a switch is set to send trains (0: its rail a's track, 1: its rail b's), once its blades are across. */
export function switchRoute(id: SwitchId): 0 | 1 {
  const sw = layoutSwitches.find((s) => s.id === id);
  return sw && (sw.picked ?? sw.rest()) > 0.5 ? 1 : 0;
}
/** Listeners told when any switch is set a new way (the train's route ahead follows). */
const switchListeners: (() => void)[] = [];
export function onSwitchChange(f: () => void): void {
  switchListeners.push(f);
}
/** How each switch has been set by hand (null: left at rest), to carry over a hot reload. */
export function switchPicks(): Partial<Record<SwitchId, number | null>> {
  return Object.fromEntries(layoutSwitches.map((sw) => [sw.id, sw.picked]));
}
/** (dev: ?points=) Each switch's route as a digit, in the layout's order: "010", the second thrown. */
export function pointsParam(): string {
  return layoutSwitches.map((sw) => switchRoute(sw.id)).join('');
}
/** (dev: ?points=) Sets the switches to the routes such a string gives, at once; any it leaves out, or not 0 or 1, as they rest. */
export function applyPointsParam(s: string): void {
  restoreSwitchPicks(Object.fromEntries(layoutSwitches.map((sw, i) => [sw.id, s[i] === '1' ? 1 : s[i] === '0' ? 0 : null])));
}
/** Sets the switches as saved, at once (their blades already across). */
export function restoreSwitchPicks(picks: Partial<Record<SwitchId, number | null>>): void {
  for (const sw of layoutSwitches) {
    sw.picked = picks[sw.id] ?? null;
    setPoints(sw.points, sw.picked ?? sw.rest());
  }
  for (const f of switchListeners) f();
}
/** (debug) Each set of points by name, with its routes' names (0, then 1); a gang shows as its first. */
const POINTS_NAMES: Partial<Record<SwitchId, [string, string, string]>> = JUNCTION_LINK === 'scissors'
  ? {
    // (the double crossover: each diagonal's pair thrown together)
    main: ['main', 'lead-in', 'ring'],
    main2: ['outer main', 'lead-in', 'ring'],
    mirror: ['scissors (outwards)', 'straight', 'diagonal'],
    xoLead2: ['scissors (inwards)', 'straight', 'diagonal'],
    }
  : {
    main: ['main', 'lead-in', 'ring'],
    mirror: ['mirror', 'curve', 'ring'],
    slipLead: ['slips', 'straight', 'slips'],
    main2: ['outer main', 'lead-in', 'ring'],
    xoLead: ['crossover (inner)', 'straight', 'crossover'],
    xoLead2: ['crossover (outer)', 'straight', 'crossover'],
    };
/** (debug) How each set of points is set: its route, and whether thrown (away from rest: not for the run track's main points, whose rest follows the train), moving or locked. */
export function pointsSummary(): string {
  return layoutSwitches
    .flatMap((sw) => {
      const names = POINTS_NAMES[sw.id];
      if (!names) return [];
      const route = switchRoute(sw.id);
      const notes = [!followsTrain(sw.id) && route !== Math.round(sw.rest()) && 'thrown', sw.points.k !== (sw.picked ?? sw.rest()) && 'moving', isSwitchLocked(sw.id) && 'locked'].filter(Boolean);
      return [`${names[0]} → ${names[route + 1]}${notes.length ? ` (${notes.join(', ')})` : ''}`];
    })
    .join(' · ');
}
/** (?debug=points) Colours each point motor by how its switch is: grey at rest, amber thrown, red locked. */
function colourMotors(): void {
  for (const sw of layoutSwitches) {
    const colour = isSwitchLocked(sw.id) ? 0xc0392b : !followsTrain(sw.id) && switchRoute(sw.id) !== Math.round(sw.rest()) ? 0xe6a019 : 0x7f8c8d;
    (sw.motor.material as THREE.MeshStandardMaterial).color.setHex(colour);
  }
}
/** Holds every switch as it's set now (driving: the main points no longer change by themselves). */
export function freezeSwitches(): void {
  for (const sw of layoutSwitches) sw.picked ??= Math.round(sw.rest());
}
/** Lets every switch go back to rest, except those `keep` says not to (under or just ahead of the train). */
export function releaseSwitches(keep: (id: SwitchId) => boolean): void {
  for (const sw of layoutSwitches) if (!keep(sw.id)) sw.picked = null;
  for (const f of switchListeners) f();
}
/** Whether any of these switches can't be thrown now (see drive.ts): the train is on them or would reach them first. */
let switchLocked: (ids: SwitchId[]) => boolean = () => false;
export function setSwitchLock(v: typeof switchLocked): void {
  switchLocked = v;
}
/** Whether a switch (with its gang) can't be thrown now. */
function isSwitchLocked(id: SwitchId): boolean {
  const sw = layoutSwitches.find((s) => s.id === id);
  return !!sw && switchLocked((sw.gang ?? [sw]).map((s) => s.id));
}
/** Sets a switch (with its gang: all to their rests, or all away from them) to route k; `now`: its blades across at once. */
export function setSwitch(id: SwitchId, k: 0 | 1, now = false): void {
  const sw = layoutSwitches.find((s) => s.id === id);
  if (!sw || switchRoute(id) === k) return;
  const away = k !== Math.round(sw.rest());
  for (const s of sw.gang ?? [sw]) {
    s.picked = away ? 1 - Math.round(s.rest()) : Math.round(s.rest());
    if (now) setPoints(s.points, s.picked);
  }
  for (const f of switchListeners) f();
}

/**
 * A turnout's switch: blades along rails a (the straight route) and b (the diverging route) from
 * their toe at toeX back `bladeLen` towards `back` (±1 in x), each opening towards its own track's
 * middle; the stretcher bar and the point motor on side `motorSide` of the track (±z), its middle
 * motorReach from the track's centre.
 * Returns it with the plan the blades sweep through.
 */
export function buildSwitch(a: JunctionRail, b: JunctionRail, toeX: number, back: 1 | -1, motorSide: 1 | -1, bladeLen: number, railMat: THREE.Material, motorReach = halfGauge() + MOTOR_REACH, toeB = toeX, gearYaw = 0): { group: THREE.Group; motor: THREE.Mesh; points: Points; sweep: V[][] } {
  const g = new THREE.Group();
  // (each blade from its own toe: where its rail meets its stock rail, which on a curve is a
  // little along from the other's)
  const path = (r: JunctionRail, toe: number) => Array.from({ length: 49 }, (_, i): V => {
    const x = toe + back * bladeLen * (1 - i / 48);
    return [x, r.z(x)];
  });
  const [pa, pb] = [path(a, toeX), path(b, toeB)];
  // (each blade lies against the other route's rail on its side: the other blade rail's partner)
  // (grass track: tongues cut to open no more than TRAM_THROW, moving only as far as the flanges need past them: see leastThrow)
  // (cut for a little less, the spare the throw is given beyond the least that clears)
  const spare = 0.005;
  const opens = grassTrack() ? TRAM_THROW - spare : undefined;
  const [oa, ob] = [bladeOutline(a, b.partner!, pa, opens), bladeOutline(b, a.partner!, pb, opens)];
  const throwBy = opens ? Math.max(leastThrow(pa, oa, [0, a.flange], b.partner!, spare, TRAM_THROW), leastThrow(pb, ob, [0, b.flange], a.partner!, spare, TRAM_THROW)) : RAIL_THROW;
  // (how far each blade swings open, from nothing at its heel to the throw at its toe: along its own
  // rail and the stock rail it lies against, whose guards the junction sets back to clear it)
  for (const [rs, p] of [[[a, b.partner!], pa], [[b, a.partner!], pb]] as const) {
    const [heel, toe] = [p[0][0], p[p.length - 1][0]];
    const [lo, hi] = [Math.min(heel, toe), Math.max(heel, toe)];
    for (const r of rs) {
      const before = r.swing;
      r.swing = (x) => Math.max(before?.(x) ?? 0, x < lo || x > hi ? 0 : (throwBy * Math.abs(x - heel)) / (hi - lo));
    }
  }
  const [ba, bb] = [makeBlade(pa, oa, [0, a.flange], railMat, throwBy), makeBlade(pb, ob, [0, b.flange], railMat, throwBy)];
  g.add(ba.pivot, bb.pivot);
  const steel = mat(0x4d5656, { metalness: 0.5, roughness: 0.5 });
  // The stretcher gear, parallel to the timbers (turned by gearYaw): the bar across between the
  // blades, and the rod out to the motor
  const barX = toeX + back * BAR_FROM_TOE;
  const half = (Math.abs(a.z(barX) - b.z(barX)) / 2) * Math.cos(gearYaw);
  const gear = new THREE.Group();
  gear.position.set(barX, 0, (a.z(barX) + b.z(barX)) / 2);
  gear.rotation.y = gearYaw;
  // (the blades, moving across together, stand their throw closer than their rails: the bar between them)
  const barHalf = half - throwBy / 2;
  const rodLen = motorReach - barHalf - MOTOR_D / 2 + 0.05; // (from the bar's end to just inside the motor)
  const bar = box(0.123, 0.082, 2 * barHalf, steel, 0, 0.267, 0);
  const rod = box(0.103, 0.082, rodLen, steel, 0, 0.267, 0);
  const motor = box(1.025, 0.615, MOTOR_D, mat(0x7f8c8d), 0, 0.308, motorSide * motorReach);
  gear.add(bar, rod, motor);
  g.add(gear);
  // (each route's red: on each rail from where that rail's blade, or the blade lying against it,
  // starts; a's rail and b's partner (a's stock rail) from a's toe, b's and a's partner from b's)
  const span = (toe: number) => [Math.min(toe, toe + back * bladeLen), Math.max(toe, toe + back * bladeLen)] as const;
  // (the diverging route's rails run on at their toes onto a's partner and a: ending square to those)
  const red = DEBUG.has('red-rail') ? ([redRoute(a, ...span(toeX), ...span(toeB)), redRoute(b, ...span(toeB), ...span(toeX), [{ x: toeB, z: a.partner!.z }, { x: toeX, z: a.z }])] as [THREE.Object3D, THREE.Object3D]) : null;
  if (red) g.add(...red);
  return { group: g, motor, points: { a: ba, b: bb, bar, rod, rodAt: motorSide * (barHalf + rodLen / 2), aOpen: a.flange, bladeLen, throwBy, k: 0, red }, sweep: [...bladeSweep(pa, oa, ba.openYaw), ...bladeSweep(pb, ob, bb.openYaw)] };
}

/**
 * Makes these the layout's switches, each added to g and set to its rest. Those with the same
 * `gang` are thrown together: all away from their rests, or all back.
 */
export function installSwitches(g: THREE.Group, built: (ReturnType<typeof buildSwitch> & { id: SwitchId; rest: () => number; gang?: string })[]): void {
  layoutSwitches = built.map(({ group, points, rest, motor, id }) => {
    g.add(group);
    setPoints(points, rest());
    return { id, points, rest, picked: null, motor, gang: null };
  });
  for (const key of new Set(built.flatMap((b) => b.gang ?? []))) {
    const gang = layoutSwitches.filter((_, i) => built[i].gang === key);
    if (gang.length > 1) for (const sw of gang) sw.gang = gang;
  }
}

/** How far past the toe the train's tail must be before the points behind it change. */
const TAIL_CLEAR = 0.615;
/** The run track's main points are set for the lead-in until the whole train has passed the toe (by TAIL_CLEAR); the other's rest set for the ring. */
const pointsTarget = () => (state.offRoute || trainOnLine().rear() > TAIL_CLEAR ? 1 : 0);
export const mainRest = (track: 1 | 2) => () => (runTrack() === track ? pointsTarget() : 1);
/** Whether a switch is the run track's main points, whose rest follows the train. */
const followsTrain = (id: SwitchId) => id === (runTrack() === 2 ? 'main2' : 'main');

function setPoints(p: Points, k: number): void {
  p.k = k;
  if (p.red) {
    // (neither while the blades are moving across)
    p.red[0].visible = k === 0;
    p.red[1].visible = k === 1;
  }
  const { a, b, bar, rod } = p;
  a.pivot.rotation.y = a.closedYaw + k * a.openYaw;
  b.pivot.rotation.y = b.closedYaw + (1 - k) * b.openYaw;
  // The bar shifts across with the blades (by their throw at the bar's position)
  const shift = p.throwBy * ((p.bladeLen - BAR_FROM_TOE) / p.bladeLen) * (k - 0.5) * p.aOpen;
  bar.position.z = shift;
  rod.position.z = shift + p.rodAt;
}

/** Moves every switch towards its setting: 0.6 s to throw (at once in still mode). A trip sets them all back to rest. */
export function updatePoints(dt: number): void {
  let changed = false;
  for (const sw of layoutSwitches) {
    if (state.run && sw.picked !== null) {
      sw.picked = null;
      changed = true;
    }
    const target = sw.picked ?? sw.rest();
    const k = sw.points.k;
    if (k === target) continue;
    const step = STILL ? 1 : dt / 0.6;
    setPoints(sw.points, target > k ? Math.min(target, k + step) : Math.max(target, k - step));
  }
  if (changed) for (const f of switchListeners) f();
  if (DEBUG.has('points')) colourMotors();
}

/**
 * The switch whose motor's top `ray` hits first, if any, and whether it can be thrown; with
 * `throwIt`, if it can, its points are thrown the other way.
 */
export function pointsUnder(ray: THREE.Raycaster, throwIt: boolean): 'free' | 'locked' | null {
  const hit = ray.intersectObjects(layoutSwitches.map((sw) => sw.motor), false)[0];
  if (!hit || !hit.face || hit.face.normal.clone().transformDirection(hit.object.matrixWorld).y < 0.9) return null;
  const sw = layoutSwitches.find((s) => s.motor === hit.object)!;
  if (state.run || isSwitchLocked(sw.id)) return 'locked';
  if (throwIt) {
    // (a gang: each to the opposite of its own rest, or all back to rest)
    const thrown = Math.abs((sw.picked ?? sw.rest()) - sw.rest()) > 0.5;
    for (const s of sw.gang ?? [sw]) s.picked = thrown ? s.rest() : 1 - s.rest();
    for (const f of switchListeners) f();
  }
  return 'free';
}
