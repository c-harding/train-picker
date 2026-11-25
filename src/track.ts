import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Terrain, trackShade, tunnelFog } from './terrain';
import { arcSlabGeometry, box, mat, mesh, mod, TAU } from './util';
import { CONTACT_WIRE_Y, FLANGEWAY, RAIL_H, RAIL_TOP, RAIL_W, RAIL_Y, THIRD_RAIL } from './railway';
import { wireStagger } from './trains/kit/pantograph';
import { consist } from './trains/consist';
import { state } from './state';
import { STILL } from './scene';
import { bladeLength, type Slip, slipZ, CLEARANCE, HOME_PLATFORM_INNER, TRACKS, HOME_PLATFORM_OUTER, JOIN_ANGLE, PLATFORM_INNER, PLATFORM_OUTER, JUNCTION_END, junctionStart, sharedTimbersFrom, RAMP_LEN, SLEEPER_PITCH, tangentYaw, CROSSOVER_RADIUS, TUNNEL_BEND } from './layout';
import { BUILDING, stations } from './stations';
import { DEBUG } from './debug';
import { type JunctionRail, layJunction } from './junction';

type V = [number, number];

/** A curved rail of radius r between angles a0..a1 (about the origin), with the rectangular cross-section. */
const railArc = (r: number, a0: number, a1: number) =>
  arcSlabGeometry(r - RAIL_W / 2, r + RAIL_W / 2, a0, a1, RAIL_H, RAIL_Y - RAIL_H / 2);
/** How far the toe of an open blade stands off from its stock rail. */
const BLADE_THROW = 0.226;

/**
 * Sleepers for the ring (radial), the lead-in and the junction, for the train's track (ring
 * radius R, lead-in along z = −R) and, with two tracks, the outer one (radius R2, along z = −R2)
 * with the slip between the train's lead-in and the outer ring. Along the lead-in and through the
 * junction they're square to the straight, and tracks that come within a sleeper's length of
 * each other share one long timber.
 */
/** A sleeper's width along the track, and the least gap between two (closer, they're merged). */
const SLEEPER_W = 0.451;
const SLEEPER_GAP = 0.205;

export function buildSleepers(R: number, leadStart: number, outer: { R2: number; links: Link[] } | null): { mesh: THREE.InstancedMesh; yawAt: (x: number, z: number) => number } {
  const L = consist.sleeperLen;
  const links = outer?.links ?? [];
  const dummy = new THREE.Object3D();
  const matrices: THREE.Matrix4[] = [];
  const laid: [number, number, number][] = [];
  const add = (x: number, z: number, yaw: number, len: number) => {
    dummy.position.set(x, 0.144, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1, len);
    dummy.updateMatrix();
    matrices.push(dummy.matrix.clone());
    laid.push([x, z, yaw]);
  };
  /** Where along a sleeper at (x, z), turned by yaw, a link crosses it, if within a sleeper's length (and a gap) of its middle. */
  const linkAlong = (l: Link, x: number, z: number, yaw: number) => {
    const [ux, uz] = [Math.sin(yaw), Math.cos(yaw)];
    const f = (t: number) => (x + t * ux > l.from && x + t * ux < l.to ? z + t * uz - l.z(x + t * ux) : NaN);
    for (let t = -L - SLEEPER_GAP; t < L + SLEEPER_GAP; t += 0.05) {
      const [a, b] = [f(t), f(t + 0.05)];
      if (a * b <= 0) return t + (0.05 * a) / (a - b);
    }
    return null;
  };
  /** A ring sleeper, long enough for any link beside it (they share it). */
  const addRing = (x: number, z: number, yaw: number) => {
    let [lo, hi] = [-L / 2, L / 2];
    for (const l of links) {
      const t = linkAlong(l, x, z, yaw);
      if (t !== null) [lo, hi] = [Math.min(lo, t - L / 2), Math.max(hi, t + L / 2)];
    }
    add(x + Math.sin(yaw) * (lo + hi) / 2, z + Math.cos(yaw) * (lo + hi) / 2, yaw, hi - lo);
  };
  // The ring tracks, each from where it joins the junction's timbers: the train's where it
  // nears its lead-in, the outer one where it nears the train's lead-in (before crossing it)
  const x0 = junctionStart(R); // the grid's anchor
  // (x on the grid already, give or take rounding, stays put)
  const [firstSquare, lastSquare] = ([[Math.ceil, -1e-6], [Math.floor, 1e-6]] as const).map(([f, e]) => (x: number) => x0 + f((x - x0) / SLEEPER_PITCH + e) * SLEEPER_PITCH);
  const xLast = lastSquare(JUNCTION_END);
  // The train's ring shares square timbers past the toe too with a link carrying the lead-in on
  // there (the mirrored slip), until they're a sleeper's length (and a gap) apart
  const onward = links.find((l) => l.ends[0] === 'ring1');
  let ringTo = JUNCTION_END;
  if (onward) while (ringTo < R && onward.z(ringTo) + Math.sqrt(R * R - ringTo * ringTo) > -L - SLEEPER_GAP) ringTo += 0.05;
  const rings = [{ r: R, from: junctionStart(R), to: lastSquare(ringTo) }, ...(outer ? [{ r: outer.R2, from: sharedTimbersFrom(outer.R2, R), to: xLast }] : [])];
  // A link within a sleeper's length (and a gap) of a ring and of another track (a lead-in, or the
  // other ring) shares their timbers: the rings there are on the square ones too (else each would
  // stretch its own radial ones to it, across the others)
  const reach = L + SLEEPER_GAP;
  for (const l of links) {
    for (let x = firstSquare(l.from); x < l.to; x += SLEEPER_PITCH) {
      const z = l.z(x);
      const near = rings.filter(({ r }) => Math.abs(Math.hypot(x, z) - r) < reach);
      const nearLead = x < xLast + 1e-6 && [R, outer?.R2 ?? NaN].some((r) => Math.abs(z + r) < reach);
      if (near.length > 1 || (near.length && nearLead)) for (const ring of near) [ring.from, ring.to] = [Math.min(ring.from, x), Math.max(ring.to, x)];
    }
  }
  /** Whether a link at (x, z) is on a ring's own (radial) sleepers there, outside its square ones. */
  const onRingSleepers = (x: number, z: number) => rings.some(({ r, from, to }) => (x < firstSquare(from) - 1e-6 || x > to + 1e-6) && Math.abs(Math.hypot(x, z) - r) < L + SLEEPER_GAP);

  // Lead-in and junction: at each sleeper, the tracks' centres, merged where their sleepers would touch
  for (let x = lastSquare(Math.max(JUNCTION_END, ...links.map((l) => l.to))); x > leadStart + 0.205; x -= SLEEPER_PITCH) {
    const zs = x < xLast + 1e-6 ? [-R, ...(outer ? [-outer.R2] : [])] : [];
    for (const l of links) if (x > l.from && x < l.to && !onRingSleepers(x, l.z(x))) zs.push(l.z(x));
    for (const { r, from, to } of rings) if (x > from - 1e-6 && x < to + 1e-6) zs.push(-Math.sqrt(r * r - x * x)); // (x is stepped there: allow for rounding)
    if (!zs.length) continue;
    zs.sort((a, b) => a - b);
    let lo = zs[0] - L / 2;
    let hi = zs[0] + L / 2;
    for (const z of [...zs.slice(1), Infinity]) {
      if (z - L / 2 - hi < SLEEPER_GAP) {
        hi = Math.max(hi, z + L / 2);
        continue;
      }
      // (a link's own, away from the others, square to it)
      const lone = links.find((l) => x > l.from && x < l.to && Math.abs(l.z(x) - (lo + hi) / 2) < 1e-9 && hi - lo === L);
      add(x, (lo + hi) / 2, lone ? -Math.atan((lone.z(x + 0.01) - lone.z(x - 0.01)) / 0.02) : 0, hi - lo);
      lo = z - L / 2;
      hi = z + L / 2;
    }
  }

  // Rings: radial sleepers, except where the junction's square ones take over
  for (const { r, from, to } of rings) {
    const rightLimit = to + SLEEPER_PITCH;
    const leftLimit = firstSquare(from) - SLEEPER_PITCH;
    const count = Math.round((TAU * r) / SLEEPER_PITCH);
    const step = TAU / count;
    /** The far side's angle (π..2π, z < 0) at x. */
    const angleAt = (x: number) => (3 * Math.PI) / 2 + Math.asin(x / r);
    const [aL, aR] = [angleAt(leftLimit), angleAt(Math.min(rightLimit, r))];
    // The ring's evenly spaced sleepers don't line up with the junction's: the last few each side
    // are spread evenly up to a pitch from its square ones, turning from radial to square, so the
    // spacing stays about a pitch along both rails (each turned at most 5° from the last)
    const span = (a: number) => step * Math.max(3, Math.ceil(Math.abs((3 * Math.PI) / 2 - a) / THREE.MathUtils.degToRad(5)));
    const [nearL, nearR] = [span(aL), span(aR)];
    const angles: number[] = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU;
      if (a > aL - nearL && a < aR + nearR) continue;
      angles.push(a);
    }
    for (const a of angles) addRing(r * Math.cos(a), r * Math.sin(a), tangentYaw(a));
    for (const [from, to] of [[aL - nearL, aL], [aR + nearR, aR]]) {
      const anchor = angles.reduce((p, a) => (Math.abs(a - from) < Math.abs(p - from) ? a : p));
      const n = Math.max(1, Math.round(Math.abs(to - anchor) / step));
      for (let k = 1; k <= n; k++) {
        const a = anchor + ((to - anchor) * k) / n;
        addRing(r * Math.cos(a), r * Math.sin(a), (1 - k / (n + 1)) * ((3 * Math.PI) / 2 - a)); // (radial: 3π/2 − a here; the one by the square ones already turned a step)
      }
    }
  }

  const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(SLEEPER_W, 0.205, 1), mat(0x6b4a2f), matrices.length);
  matrices.forEach((m, i) => sleepers.setMatrixAt(i, m));
  sleepers.castShadow = true;
  sleepers.receiveShadow = true;
  sleepers.computeBoundingSphere();
  const yawAt = (x: number, z: number) => laid.reduce((p, s) => (Math.hypot(s[0] - x, s[1] - z) < Math.hypot(p[0] - x, p[1] - z) ? s : p))[2];
  return { mesh: sleepers, yawAt };
}

const railMatOnce = () => polishedTops(plainRailMat());
/** The rails' steel without the bright top. */
const plainRailMat = () => mat(0x9aa3ab, { metalness: 0.8, roughness: 0.35 });
/** Guard rails (wing and check rails): darker, as wheels don't wear them bright. */
const guardRailMat = () => mat(0x5d656c, { metalness: 0.8, roughness: 0.45 });

/**
 * The running rails' tops, worn bright by the wheels: a rail material drawn lighter on faces
 * pointing up at the rails' top height (by the geometry's normal, which unlit materials have too). Check rails, a little lower, and the panels between keep
 * the plain grey; where they meet a running rail its bright top is the higher face.
 */
function polishedTops<T extends THREE.Material>(m: T): T {
  m.onBeforeCompile = (shader) => {
    const decl = '#include <common>\nvarying float vRailTop;';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', decl)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vRailTop = step(0.9, normalize(mat3(modelMatrix) * normal).y) * step(${(RAIL_TOP - 0.004).toFixed(4)}, (modelMatrix * vec4(transformed, 1.0)).y);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', decl)
      // (a light silver, and less metallic: metal with nothing to reflect looks dark)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.52, 0.55), vRailTop);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.45, vRailTop);');
  };
  m.customProgramCacheKey = () => 'polished-rail-tops';
  return m;
}

/** How far from its toe a switch's stretcher bar and point motor are. */
const BAR_FROM_TOE = 0.718;
/** A point motor's depth (across the track), and how far beyond the rail its middle usually stands. */
const MOTOR_D = 0.718;
const MOTOR_REACH = 1.538;

/**
 * A switch blade along rail r (heel to toe, as it lies closed), pivoting at its heel; open, its
 * toe swings BLADE_THROW to r's flange side. Its running edge is r's; its back follows the inside
 * face of its stock rail (the other route's rail it lies against), so it tapers to nothing at the
 * toe and lies flush against it, never more than a rail's width.
 */
function bladeOutline(r: JunctionRail, stock: JunctionRail, path: V[]): V[] {
  const face = (q: JunctionRail, x: number) => q.z(x) + (q.flange * RAIL_W) / 2;
  const edges = path.map(([x, z], i): [V, V] => {
    const [q, o] = [path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)]];
    // (the unit normal towards +z)
    const l = Math.hypot(q[0] - o[0], q[1] - o[1]) * Math.sign(q[0] - o[0]);
    const [nx, nz] = [-(q[1] - o[1]) / l, (q[0] - o[0]) / l];
    const w = THREE.MathUtils.clamp((face(stock, x) - face(r, x)) * -r.flange, 0, RAIL_W);
    const at = (off: number): V => [x + nx * off, z + nz * off];
    return [at((r.flange * RAIL_W) / 2), at(r.flange * (RAIL_W / 2 - w))];
  });
  return [...edges.map((e) => e[0]), ...edges.map((e) => e[1]).reverse()];
}

function makeBlade(path: V[], outline: V[], open: V, material: THREE.Material): Blade {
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
  return { pivot, closedYaw: 0, openYaw: (sign * BLADE_THROW) / len };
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
  /** 0 = set for the straight route, 1 = for the diverging one. */
  k: number;
  /** (?debug=red-rail) Each route's red rails along the blades, shown once the points are set for it. */
  red: [THREE.Object3D, THREE.Object3D] | null;
}

/**
 * Every switch in the layout: its points, the setting it rests at (the train's follows the
 * train), any setting picked by clicking its motor while the train stands (until the next trip),
 * and the motor; and the switches thrown with it (the slips' four go together), if any.
 */
/** The layout's switches, by where they are (see buildJunction). */
export type SwitchId = 'main' | 'mirror' | 'main2' | 'slipLead' | 'slipRing' | 'slip2Ring' | 'slip2Lead' | 'mirrorRing' | 'xoLead' | 'xoLead2';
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
/** Sets the switches as saved, at once (their blades already across). */
export function restoreSwitchPicks(picks: Partial<Record<SwitchId, number | null>>): void {
  for (const sw of layoutSwitches) {
    sw.picked = picks[sw.id] ?? null;
    setPoints(sw.points, sw.picked ?? sw.rest());
  }
  for (const f of switchListeners) f();
}
/** (debug) Each set of points by name, with its routes' names (0, then 1); a gang shows as its first. */
const POINTS_NAMES: Partial<Record<SwitchId, [string, string, string]>> = {
  main: ['main', 'lead-in', 'ring'],
  mirror: ['mirror', 'curve', 'ring'],
  slipLead: ['slips', 'straight', 'slips'],
  main2: ['outer main', 'lead-in', 'ring'],
  xoLead: ['crossover (inner)', 'straight', 'crossover'],
  xoLead2: ['crossover (outer)', 'straight', 'crossover'],
};
/** (debug) How each set of points is set: its route, and whether thrown (away from rest: not for the train's main points, whose rest follows the train), moving or locked. */
export function pointsSummary(): string {
  return layoutSwitches
    .flatMap((sw) => {
      const names = POINTS_NAMES[sw.id];
      if (!names) return [];
      const route = switchRoute(sw.id);
      const notes = [sw.id !== 'main' && route !== Math.round(sw.rest()) && 'thrown', sw.points.k !== (sw.picked ?? sw.rest()) && 'moving', isSwitchLocked(sw.id) && 'locked'].filter(Boolean);
      return [`${names[0]} → ${names[route + 1]}${notes.length ? ` (${notes.join(', ')})` : ''}`];
    })
    .join(' · ');
}
/** (?debug=points) Colours each point motor by how its switch is: grey at rest, amber thrown, red locked. */
function colourMotors(): void {
  for (const sw of layoutSwitches) {
    const colour = isSwitchLocked(sw.id) ? 0xc0392b : sw.id !== 'main' && switchRoute(sw.id) !== Math.round(sw.rest()) ? 0xe6a019 : 0x7f8c8d;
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
export function isSwitchLocked(id: SwitchId): boolean {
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
function buildSwitch(a: JunctionRail, b: JunctionRail, toeX: number, back: 1 | -1, motorSide: 1 | -1, bladeLen: number, railMat: THREE.Material, motorReach = consist.halfGauge + MOTOR_REACH, toeB = toeX, gearYaw = 0): { group: THREE.Group; motor: THREE.Mesh; points: Points; sweep: V[][] } {
  const g = new THREE.Group();
  // (each blade from its own toe: where its rail meets its stock rail, which on a curve is a
  // little along from the other's)
  const path = (r: JunctionRail, toe: number) => Array.from({ length: 49 }, (_, i): V => {
    const x = toe + back * bladeLen * (1 - i / 48);
    return [x, r.z(x)];
  });
  const [pa, pb] = [path(a, toeX), path(b, toeB)];
  // (each blade lies against the other route's rail on its side: the other blade rail's partner)
  const [oa, ob] = [bladeOutline(a, b.partner!, pa), bladeOutline(b, a.partner!, pb)];
  const [ba, bb] = [makeBlade(pa, oa, [0, a.flange], railMat), makeBlade(pb, ob, [0, b.flange], railMat)];
  g.add(ba.pivot, bb.pivot);
  const steel = mat(0x4d5656, { metalness: 0.5, roughness: 0.5 });
  // The stretcher gear, parallel to the timbers (turned by gearYaw): the bar across between the
  // blades, and the rod out to the motor
  const barX = toeX + back * BAR_FROM_TOE;
  const half = (Math.abs(a.z(barX) - b.z(barX)) / 2) * Math.cos(gearYaw);
  const gear = new THREE.Group();
  gear.position.set(barX, 0, (a.z(barX) + b.z(barX)) / 2);
  gear.rotation.y = gearYaw;
  const rodLen = motorReach - half - MOTOR_D / 2 + 0.05; // (from the rail to just inside the motor)
  const bar = box(0.123, 0.082, 2 * half, steel, 0, 0.267, 0);
  const rod = box(0.103, 0.082, rodLen, steel, 0, 0.267, 0);
  const motor = box(1.025, 0.615, MOTOR_D, mat(0x7f8c8d), 0, 0.308, motorSide * motorReach);
  gear.add(bar, rod, motor);
  g.add(gear);
  // (each route's red from its own toe)
  const span = (toe: number) => [Math.min(toe, toe + back * bladeLen), Math.max(toe, toe + back * bladeLen)] as const;
  const red = DEBUG.has('red-rail') ? ([redRoute(a, ...span(toeX)), redRoute(b, ...span(toeB))] as [THREE.Object3D, THREE.Object3D]) : null;
  if (red) g.add(...red);
  return { group: g, motor, points: { a: ba, b: bb, bar, rod, rodAt: motorSide * (half + rodLen / 2), aOpen: a.flange, bladeLen, k: 0, red }, sweep: [...bladeSweep(pa, oa, ba.openYaw), ...bladeSweep(pb, ob, bb.openYaw)] };
}

/** (?debug=red-rail) The red flange space along the route of rail r and its partner, from x0 to x1 (see buildRedRails). */
function redRoute(r: JunctionRail, x0: number, x1: number): THREE.Mesh {
  const parts = [r, r.partner!].map((q) => redStrip(q.z, x0, x1, q.flange * (RAIL_W / 2 + FLANGEWAY / 2)));
  const m = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshBasicMaterial({ color: 0xff0000 }));
  parts.forEach((p) => p.dispose());
  return m;
}

/**
 * (?debug=red-rail) A red bar along the line z(x) set off by o along its normal, from x0 to x1: one
 * strip, each section square to the line, so it neither cracks round a curve nor ends askew.
 */
function redStrip(z: (x: number) => number, x0: number, x1: number, o: number): THREE.BufferGeometry {
  const n = Math.max(1, Math.ceil((x1 - x0) / 0.25));
  const pos: number[] = [];
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    const k = (z(x + 1e-4) - z(x - 1e-4)) / 2e-4;
    const l = Math.hypot(1, k);
    const [nx, nz] = [-k / l, 1 / l];
    for (const side of [-1, 1]) {
      const w = o + (side * FLANGEWAY) / 2;
      for (const y of [RED_BOTTOM, RED_BOTTOM + RED_H]) pos.push(x + nx * w, y, z(x) + nz * w);
    }
  }
  // (four corners per section: inner bottom, inner top, outer bottom, outer top)
  const idx: number[] = [];
  const quad = (a: number, b: number, c: number, d: number) => idx.push(a, b, c, a, c, d);
  for (let i = 0; i < n; i++) {
    const [s, t] = [4 * i, 4 * (i + 1)];
    quad(s + 1, s + 3, t + 3, t + 1); // top
    quad(s, t, t + 2, s + 2); // bottom
    quad(s, s + 1, t + 1, t); // inner side
    quad(s + 2, t + 2, t + 3, s + 3); // outer side
  }
  quad(0, 2, 3, 1);
  const e = 4 * n;
  quad(e, e + 1, e + 3, e + 2);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  return geo;
}

/** x of a turnout's crossing behind its toe at x = 0, for a diverging curve of radius r. */
const crossingX = (r: number) => -Math.sqrt((r + consist.halfGauge) ** 2 - (r - consist.halfGauge) ** 2);

/**
 * All the rails round the junction: the train's track (ring radius R, lead-in along z = −R from
 * leadStart, its points at x = 0 thrown as it passes) and with two tracks the outer one (radius R2,
 * lead-in along z = −R2, its points set for the ring), where its ring crosses the train's lead-in,
 * and the crossover between the lead-ins. Where rails meet they're laid by layJunction; elsewhere
 * as plain rails.
 */
export function buildJunction(R: number, leadStart: number, outer: { R2: number; crossover: { from: number; to: number } | null; slip: Slip | null; slip2: Slip | null } | null, yawAt: (x: number, z: number) => number = () => 0): THREE.Group {
  const hg = consist.halfGauge;
  const g = new THREE.Group();
  const railMat = railMatOnce();
  const rails: JunctionRail[] = [];
  const add = (z: (x: number) => number, x0: number, x1: number, flange: 1 | -1, blades: [number, number][] = []) => {
    const r: JunctionRail = { z, x0, x1, flange, partner: null, blades };
    rails.push(r);
    return r;
  };
  const pair = (a: JunctionRail, b: JunctionRail) => {
    a.partner = b;
    b.partner = a;
  };
  const line = (z: number) => () => z;
  /** A circle about (cx, cz), its side towards −z (below) or +z. */
  const circle = (cx: number, cz: number, r: number, below: boolean) => (x: number) => cz + (below ? -1 : 1) * Math.sqrt(r * r - (x - cx) ** 2);
  // The stretch laid as a junction: from far enough before each crossing for its guards
  const margin = 5;
  const ringFrom = (r: number, crossing: number) => Math.max(crossing - margin, -0.9 * (r - hg));
  const xr1 = ringFrom(R, crossingX(R));
  const R2 = outer?.R2 ?? NaN;
  /**
   * Where a slip touching the outer ring at x has its rails meet the ring's: the inner one's and the
   * outer one's, each set off half a gauge along the line to the ring's centre, so a little in or out.
   */
  const onRingOf = (x: number): [number, number] => [(x * (R2 - hg)) / R2, (x * (R2 + hg)) / R2];
  const crossover = outer?.crossover ?? null;
  const slip = outer?.slip ?? null;
  const slip2 = outer?.slip2 ?? null;
  // (the inner slip leaves the outer ring short of the diamond)
  const xr2 = outer ? Math.max(Math.min(ringFrom(R2, Math.min(crossingX(R2), -Math.sqrt((R2 + hg) ** 2 - (R - hg) ** 2))), slip2 ? slip2.from - margin : Infinity), -0.95 * (R2 - hg)) : Infinity;
  const [bs, bsFar] = slip?.blades ?? [0, 0];
  const xw = Math.max(leadStart, Math.min(xr1, xr2, crossover ? crossover.from - 1 : Infinity, slip ? slip.from - 1 : Infinity));
  const xEnd = 0.5; // (the rings a little past the toes)
  // The inner slip mirrored across the toe (see mirrorLink): x = −x of the inner slip's; to the ring
  // where its rails touch the ring's, and the rings on far enough for its points there
  const mirror = slip2 && { to: -slip2.to, ring: onRingOf(-slip2.from), centre: -slip2.centre[0] };
  const xEnd1 = mirror ? Math.max(xEnd, -crossingX(R) + margin) : xEnd;
  const xEnd2 = mirror ? mirror.ring[1] + xEnd : xEnd;
  const Rc = CROSSOVER_RADIUS;
  const bc = bladeLength(Rc);

  /** The tracks' centre lines' z at x, near the junction. */
  const centres = (x: number) => [
    -R,
    ...(outer ? [-R2] : []),
    ...[R, R2].filter((r) => Math.abs(x) < r).map((r) => circle(0, 0, r, true)(x)),
    ...[slip, slip2].flatMap((sl) => (sl && x > sl.from && x < sl.to ? [slipZ(sl, x)] : [])),
    ...(slip2 && x > -slip2.to && x < -slip2.from ? [slipZ(slip2, -x)] : []),
  ];
  /**
   * A switch of rails a and b (see buildSwitch), its motor on the side `prefer` unless the other
   * needs less reach: as near as usual, or else just beyond whichever track stands in the way.
   */
  const switchAt = (a: JunctionRail, b: JunctionRail, toeX: number, back: 1 | -1, len: number, prefer: 1 | -1, toeB = toeX) => {
    const x = toeX + back * BAR_FROM_TOE;
    const zc = (a.z(x) + b.z(x)) / 2;
    const yaw = yawAt(x, zc);
    const room = consist.sleeperLen / 2 + MOTOR_D / 2 + 0.1; // (a motor clear of a track's sleepers)
    const reach = (side: number) => {
      let r = hg + MOTOR_REACH;
      for (const dz of centres(x).map((z) => (z - zc) * side * Math.cos(yaw)).filter((dz) => dz > 0.5).sort((u, v) => u - v)) if (Math.abs(dz - r) < room) r = dz + hg + MOTOR_REACH;
      return r;
    };
    const [near, far] = [reach(prefer), reach(-prefer)];
    return far < near ? buildSwitch(a, b, toeX, back, -prefer as 1 | -1, len, railMat, far, toeB, yaw) : buildSwitch(a, b, toeX, back, prefer, len, railMat, near, toeB, yaw);
  };
  const onRing = onRingOf;
  /** The links' rail pairs and the x between their switches' blades (for the red rails). */
  const linkReds: [JunctionRail, JunctionRail, number, number][] = [];
  const b1 = bladeLength(R);
  // (with the mirror, the lead-in's rails carry on past the toe as its rails: straight, then curving)
  const lead = (o: number) => (mirror ? (x: number) => (x < mirror.to ? -R + o : circle(mirror.centre, slip2!.centre[1], slip2!.radius - o, true)(x)) : line(-R + o));
  const A1 = add(lead(hg), xw, mirror ? mirror.ring[0] : 0, -1, [[-b1, 0], ...(slip2 ? [[slip2.to - slip2.blades[1], slip2.to], [0, b1]] as [number, number][] : [])]);
  const link = crossover ?? slip;
  const S1 = add(lead(-hg), xw, mirror ? mirror.ring[1] : 0, 1, [...(link ? [[link.from, link.from + (slip ? bs : bc)]] as [number, number][] : []), ...(mirror ? [[mirror.ring[1] - slip2!.blades[0], mirror.ring[1]]] as [number, number][] : [])]);
  const O1 = add(circle(0, 0, R + hg, true), xr1, xEnd1, 1, [[-b1, 0], ...(mirror ? [[0, b1]] as [number, number][] : [])]);
  const I1 = add(circle(0, 0, R - hg, true), xr1, xEnd1, -1);
  pair(A1, S1);
  pair(O1, I1);
  const switches: (ReturnType<typeof buildSwitch> & { rest: () => number; slip?: boolean; mirror?: boolean; id: SwitchId })[] = [{ ...buildSwitch(A1, O1, 0, -1, TRACKS === 2 ? 1 : -1, b1, railMat), rest: pointsTarget, id: 'main' }];
  const plain: { z: number }[] = [{ z: -R + hg }, { z: -R - hg }];
  const rings = [R + hg, R - hg].map((r) => ({ r, from: xr1, to: xEnd1 }));
  if (outer) {
    const b2 = bladeLength(R2);
    const A2 = add(line(-R2 + hg), xw, 0, -1, [[-b2, 0], ...(crossover ? [[crossover.to - bc, crossover.to] as [number, number]] : [])]);
    const S2 = add(line(-R2 - hg), xw, 0, 1);
    const O2 = add(circle(0, 0, R2 + hg, true), xr2, xEnd2, 1, [[-b2, 0], ...(slip ? [[onRing(slip.to)[1] - bsFar, onRing(slip.to)[1]] as [number, number]] : [])]);
    const I2 = add(circle(0, 0, R2 - hg, true), xr2, xEnd2, -1, slip2 ? [[onRing(slip2.from)[0], onRing(slip2.from)[0] + slip2.blades[0]], [mirror!.ring[0] - slip2.blades[0], mirror!.ring[0]]] : []);
    pair(A2, S2);
    pair(O2, I2);
    switches.push({ ...buildSwitch(A2, O2, 0, -1, -1, b2, railMat), rest: () => 1, id: 'main2' });
    plain.push({ z: -R2 + hg }, { z: -R2 - hg });
    rings.push(...[R2 + hg, R2 - hg].map((r) => ({ r, from: xr2, to: xEnd2 })));
    if (crossover) {
      // Two curves reversing halfway: leaving the train's track outwards, arriving on the outer one
      const { from, to } = crossover;
      const mid = (from + to) / 2;
      const rail = (o: number) => (x: number) => (x < mid ? circle(from, -R - Rc, Rc + o, false)(x) : circle(to, -R2 + Rc, Rc - o, true)(x));
      const Xp = add(rail(hg), from, to, -1, [[from, from + bc]]);
      const Xm = add(rail(-hg), from, to, 1, [[to - bc, to]]);
      pair(Xp, Xm);
      linkReds.push([Xp, Xm, from + bc, to - bc]);
      switches.push({ ...buildSwitch(S1, Xp, from, 1, 1, bc, railMat), rest: () => 0, id: 'xoLead' });
      switches.push({ ...buildSwitch(A2, Xm, to, -1, -1, bc, railMat), rest: () => 0, id: 'xoLead2' });
    }
    if (slip) {
      // Leaving the train's lead-in outwards, onto the outer ring where it touches it (see slipAt).
      // Short of each end it runs below the track it joins, so the blades are the rails facing each
      // other there: the lead-in's −z one and the slip's +z one, then the ring's −z one and the
      // slip's +z one again
      const { from, to, centre: [cx, cz], radius } = slip;
      const [toP, toM] = onRing(to);
      const Sp = add(circle(cx, cz, radius + hg, false), from, toP, -1, [[from, from + bs], [toP - bsFar, toP]]);
      const Sm = add(circle(cx, cz, radius - hg, false), from, toM, 1);
      pair(Sp, Sm);
      linkReds.push([Sp, Sm, from + bs, toP - bsFar]);
      switches.push({ ...switchAt(S1, Sp, from, 1, bs, 1), rest: () => 0, slip: true, id: 'slipLead' });
      switches.push({ ...switchAt(Sp, O2, toP, -1, bsFar, -1, toM), rest: () => 1, slip: true, id: 'slipRing' });
    }
    if (slip2) {
      // Leaving the outer ring inwards short of the diamond, onto the train's lead-in past it (see
      // slip2At). Past each end it runs above the track it leaves, so the blades are the rails
      // facing each other there: the ring's +z one and the slip's −z one, then the lead-in's +z one
      // and the slip's −z one again
      const { from, to, centre: [cx, cz], radius, blades: [bA, bB] } = slip2;
      const [frP, frM] = onRing(from);
      const Bm = add(circle(cx, cz, radius + hg, true), frM, to, 1, [[frM, frM + bA], [to - bB, to]]);
      const Bp = add(circle(cx, cz, radius - hg, true), frP, to, -1);
      pair(Bm, Bp);
      linkReds.push([Bm, Bp, frM + bA, to - bB]);
      switches.push({ ...switchAt(I2, Bm, frP, 1, bA, 1, frM), rest: () => 0, slip: true, id: 'slip2Ring' });
      switches.push({ ...switchAt(A1, Bm, to, -1, bB, 1), rest: () => 0, slip: true, id: 'slip2Lead' });
      // Its mirror (the rails above): points toe to toe with the train's, and onto the ring
      linkReds.push([S1, A1, b1, mirror!.ring[1] - bA]);
      switches.push({ ...buildSwitch(A1, O1, 0, 1, TRACKS === 2 ? 1 : -1, b1, railMat), rest: () => 1, mirror: true, id: 'mirror' });
      switches.push({ ...switchAt(I2, S1, mirror!.ring[0], -1, bA, 1, mirror!.ring[1]), rest: () => 0, mirror: true, id: 'mirrorRing' });
    }
  }
  // (?debug=red-rail) The links' own red rails, along their rails between their switches' blades
  if (DEBUG.has('red-rail') && linkReds.length) {
    const parts = linkReds.flatMap(([a, b, x0, x1]) => [a, b].map((r) => redStrip(r.z, x0, x1, r.flange * (RAIL_W / 2 + FLANGEWAY / 2))));
    g.add(new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshBasicMaterial({ color: 0xff0000 })));
  }
  layoutSwitches = switches.map(({ group, points: p, rest, motor, id }) => {
    g.add(group);
    setPoints(p, rest());
    return { id, points: p, rest, picked: null, motor, gang: null };
  });
  // The slips' points are thrown together: all set for the slips, or all for the plain tracks
  const slipGang = layoutSwitches.filter((_, i) => switches[i].slip);
  if (slipGang.length > 1) for (const sw of slipGang) sw.gang = slipGang;
  const mirrorGang = layoutSwitches.filter((_, i) => switches[i].mirror);
  if (mirrorGang.length > 1) for (const sw of mirrorGang) sw.gang = mirrorGang;
  const laid = layJunction(rails, switches.flatMap((s) => s.sweep));
  g.add(mesh(laid.rails, railMat), mesh(laid.guards, guardRailMat()), mesh(laid.plates, railMat));
  // Elsewhere: the lead-ins up to the junction, and the rings round from it
  if (xw > leadStart) for (const { z } of plain) g.add(box(xw - leadStart, RAIL_H, RAIL_W, railMat, (leadStart + xw) / 2, RAIL_Y, z));
  for (const { r, from, to } of rings) g.add(mesh(railArc(r, -Math.acos(to / r), -Math.acos(from / r) + TAU), railMat));
  g.traverse((c) => {
    c.castShadow = true;
    c.receiveShadow = true;
  });
  return g;
}

/** z of the crossover's centre line at x (from ≤ x ≤ to): leaving the track at z = −R on one curve, reversing halfway onto another into the track s further out. */
export function crossoverZ(R: number, s: number, from: number, to: number, x: number): number {
  const Rc = CROSSOVER_RADIUS;
  return x < (from + to) / 2 ? -R - Rc + Math.sqrt(Rc * Rc - (x - from) ** 2) : -R - s + Rc - Math.sqrt(Rc * Rc - (x - to) ** 2);
}

/**
 * With two tracks, a link that lets a train cross between them (the crossover, or a slip): its
 * centre line z(x) from x = from to x = to, and where its switches' blades are on the track at
 * either end (their x, along that track's rails).
 */
export type LinkEnd = 'lead1' | 'lead2' | 'ring1' | 'ring2';
export interface Link {
  from: number;
  to: number;
  z: (x: number) => number;
  spans: [[number, number], [number, number]];
  /** The track each end is on: the train's lead-in, the outer one's, or either ring. */
  ends: [LinkEnd, LinkEnd];
}

/** (?debug=red-rail) The red bars' depth, and their bottom: from 5 mm below the rail top. */
const RED_H = 0.03;
const RED_BOTTOM = RAIL_TOP - 0.005 - RED_H;

/**
 * Debug (?debug=red-rail): the space the wheels' flanges need, as a red bar against the inner
 * face of each running rail: across the whole 50 mm flangeway (a real flange is 32 mm thick) and
 * 30 mm deep, from 5 mm below the rail top. Anything touching it is in a wheel's way. Built along each track's centre line: the
 * train's (ring radius R, lead-in along z = −R, tunnel curve) and with two tracks the outer one
 * and the crossover. Along switch blades each switch has its own, per route (see redRoute).
 */
export function buildRedRails(R: number, leadStart: number, outer: { R2: number; links: Link[] } | null): THREE.Group {
  const g = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({ color: 0xff0000 });
  const W = FLANGEWAY; // (from the rail's face across the whole flangeway)
  const H = RED_H;
  const bottom = RED_BOTTOM;
  const d = consist.halfGauge - RAIL_W / 2 - W / 2; // each red rail's centre from the track's
  /** A mesh of both red rails round an arc about (cx, cz) of radius r, between angles a0 < a1. */
  const arc = (cx: number, cz: number, r: number, a0: number, a1: number) =>
    new THREE.Mesh(
      mergeGeometries([-d, d].map((o) => arcSlabGeometry(r + o - W / 2, r + o + W / 2, a0, a1, H, bottom).translate(cx, 0, cz)))!,
      material,
    );
  /** Both red rails along a straight lead-in at z, from x0 to x1. */
  const line = (z: number, x0: number, x1: number) =>
    new THREE.Mesh(mergeGeometries([-d, d].map((o) => new THREE.BoxGeometry(x1 - x0, H, W).translate((x0 + x1) / 2, bottom + H / 2, z + o)))!, material);
  /**
   * Both red rails round the ring of radius r from x = x0 forwards (round the ring) to x = x1, both
   * on its far side: each ending at the angle of its rail's point at that x (a blade's section,
   * set off from the rail along its normal, takes over there: on a circle that keeps the angle).
   */
  const ring = (r: number, x0: number, x1: number) =>
    new THREE.Mesh(
      mergeGeometries([-d, d].map((o) => {
        const at = (x: number) => JOIN_ANGLE + Math.asin(x / (r + Math.sign(o) * consist.halfGauge));
        const a0 = at(x0);
        return arcSlabGeometry(r + o - W / 2, r + o + W / 2, a0, at(x1) + (at(x1) <= a0 ? TAU : 0), H, bottom);
      }))!,
      material,
    );
  // Each track: its ring and lead-in, and round the tunnel's curve; up to the blades of its
  // points, and of the links' where they join it (between a toe and its heel)
  const links = outer?.links ?? [];
  /** The links' blades on a track, as x spans in order along it (round a ring from its points: x > 0 first). */
  const order = ([u]: number[]) => (u < 0 ? TAU * R : 0) + u;
  const gaps = (track: LinkEnd) => links.flatMap((l) => l.ends.flatMap((e, i) => (e !== track ? [] : [l.spans[i]]))).sort((u, v) => order(u) - order(v));
  /** The pieces from x0 to x1 between the gaps, each added as piece(from, to). */
  const between = (spans: number[][], x0: number, x1: number, piece: (a: number, b: number) => THREE.Object3D) => {
    let at = x0;
    for (const [u, v] of spans) {
      g.add(piece(at, u));
      at = v;
    }
    g.add(piece(at, x1));
  };
  // (from the far end of any blades on its far side from the points)
  g.add(ring(R, gaps('ring1')[0]?.[1] ?? 0, -bladeLength(R)));
  between(gaps('lead1'), leadStart, -bladeLength(R), (a, b) => line(-R, a, b));
  g.add(arc(leadStart, 0, R, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2));
  if (outer) {
    const { R2 } = outer;
    // (round the ring from the points, so the gaps short of it come in order along it)
    between(gaps('ring2'), 0, -bladeLength(R2), (a, b) => ring(R2, a, b));
    between(gaps('lead2'), leadStart, -bladeLength(R2), (a, b) => line(-R2, a, b));
    g.add(arc(leadStart, 0, R2, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2));
  }
  return g;
}

/** Points are set for the lead-in until the whole train has passed the toe. */
const pointsTarget = () => (state.offRoute || state.s - consist.tail > 0.615 ? 1 : 0);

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
  const shift = BLADE_THROW * ((p.bladeLen - BAR_FROM_TOE) / p.bladeLen) * (k - 0.5) * p.aOpen;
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

/**
 * How lit a point inside the tunnel is: full light at the start of the curve,
 * fading to near-black a few units in (matching the stone lining). Shadows only
 * block the sun, not the sky light, so the darkness has to be painted on.
 */
function tunnelLight(x: number, z: number, x0: number, R: number): number {
  // (−π/2 at the start of the curve, round to −π/2 − TUNNEL_BEND at its end: past −π, atan2 wraps)
  const a = Math.atan2(z, x - x0);
  const phi = a > Math.PI / 2 ? a - 2 * Math.PI : a;
  return trackShade(Math.max(0, (-Math.PI / 2 - phi) * R));
}

/** Add a vertex colour attribute that darkens the geometry with depth into the tunnel. */
function darkenInTunnel(geo: THREE.BufferGeometry, x0: number, R: number): THREE.BufferGeometry {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    colors.fill(tunnelLight(pos.getX(i), pos.getZ(i), x0, R), i * 3, i * 3 + 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Sleepers and rails round the curve inside the tunnel (TUNNEL_BEND, centre (x0, 0), radius R), and the
 * bed between radii `bed` if given (one bed under both tracks).
 */
export function buildTunnelTrack(R: number, x0: number, bed: [number, number] | null): THREE.Group {
  const g = new THREE.Group();
  if (bed) {
    // World angles −π/2 − TUNNEL_BEND..−π/2 about (x0, 0); RingGeometry's θ maps to world −θ once laid flat.
    const ballastGeo = new THREE.RingGeometry(bed[0], bed[1], Math.ceil((TUNNEL_BEND * bed[1]) / 0.513), 4, Math.PI / 2, TUNNEL_BEND) // (fine enough for the fade)
      .rotateX(-Math.PI / 2)
      .translate(x0, 0.062, 0);
    const ballast = new THREE.Mesh(
      darkenInTunnel(ballastGeo, x0, R),
      tunnelFog(mat(0x9a8f80, { roughness: 1, vertexColors: true })),
    );
    ballast.visible = !DEBUG.has('no-ballast');
    g.add(ballast);
  }

  const count = Math.floor((TUNNEL_BEND * R) / SLEEPER_PITCH);
  const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(SLEEPER_W, 0.205, consist.sleeperLen), tunnelFog(mat(0x6b4a2f)), count);
  const dummy = new THREE.Object3D();
  const shade = new THREE.Color();
  for (let k = 0; k < count; k++) {
    const phi = -Math.PI / 2 - ((k + 0.5) * SLEEPER_PITCH) / R;
    const x = x0 + R * Math.cos(phi);
    const z = R * Math.sin(phi);
    dummy.position.set(x, 0.144, z);
    dummy.rotation.set(0, tangentYaw(phi), 0);
    dummy.updateMatrix();
    sleepers.setMatrixAt(k, dummy.matrix);
    const l = tunnelLight(x, z, x0, R);
    sleepers.setColorAt(k, shade.setRGB(l, l, l));
  }
  g.add(sleepers);

  // The same steel as outside (unlit grey would show the dark rail sides light), faded with depth
  const railMat = tunnelFog(polishedTops(plainRailMat()));
  railMat.vertexColors = true;
  for (const r of [R - consist.halfGauge, R + consist.halfGauge]) {
    const rail = railArc(r, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2).translate(x0, 0, 0);
    g.add(mesh(darkenInTunnel(rail, x0, R), railMat));
  }
  // The fade alone darkens them: the hill's shadow would fall across in a hard edge
  g.traverse((o) => (o.receiveShadow = false));
  return g;
}

/** A track's centre line, for keeping a third rail clear of it: a ring of radius r, a lead-in along z (x ≤ 0), or a polyline. */
export type CentreLine = { ring: number } | { lead: number } | { pts: [number, number][] };

/** Distance from (x, z) to a centre line. */
function distanceTo(line: CentreLine, x: number, z: number): number {
  if ('ring' in line) return Math.abs(Math.hypot(x, z) - line.ring);
  if ('lead' in line) return x <= 0 ? Math.abs(z - line.lead) : Math.hypot(x, z - line.lead);
  let d = Infinity;
  for (let i = 1; i < line.pts.length; i++) {
    const [ax, az] = line.pts[i - 1];
    const [bx, bz] = line.pts[i];
    const t = THREE.MathUtils.clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2), 0, 1);
    d = Math.min(d, Math.hypot(x - ax - t * (bx - ax), z - az - t * (bz - az)));
  }
  return d;
}

/**
 * Bottom-contact third rail on brackets under a cover, for the track of ring radius R whose
 * lead-in runs along z = −R: on the side away from its platforms, `ringSide` +1 outside the
 * ring (−1 inside) and `leadSide` +1 towards +z of the lead-in (−1 the other way; the same
 * side round the tunnel's curve). It stops wherever it would come near another track's
 * centre line (`others`, its own other branch included): where the lines meet or cross.
 */
export function buildThirdRail(R: number, x0: number, ringSide: 1 | -1, leadSide: 1 | -1, others: CentreLine[], homeX: number): THREE.Group {
  const g = new THREE.Group();
  const T = THIRD_RAIL;
  const steel = mat(0x8a9097, { metalness: 0.6, roughness: 0.45 });
  const coverMat = mat(0xb9b4a4, { roughness: 0.7 });
  const bracketMat = mat(0x4a4e52, { roughness: 0.7 });
  const top = T.bottom + T.h;
  const coverY = top + 0.03;
  const posts: THREE.Matrix4[] = [];
  const arms: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const postAt = (x: number, z: number, yaw: number, out: THREE.Vector3) => {
    // A post outside the rail, and an arm over its top holding it, under the cover
    const pp = new THREE.Vector3(x, 0, z).addScaledVector(out, 0.14);
    dummy.position.set(pp.x, (0.1 + coverY - 0.006) / 2, pp.z); // stops just under the cover, not on its face
    dummy.rotation.set(0, yaw, 0);
    dummy.updateMatrix();
    posts.push(dummy.matrix.clone());
    const pa = new THREE.Vector3(x, 0, z).addScaledVector(out, 0.07);
    dummy.position.set(pa.x, top + 0.014, pa.z); // just clear of the rail's top face
    dummy.updateMatrix();
    arms.push(dummy.matrix.clone());
  };
  // An arc of rail about (cx, 0) at radius r between angles a0 and a1; s: +1 if outwards
  // (larger radius) is away from the track; dark: in the tunnel
  const arc = (cx: number, r: number, a0: number, a1: number, s: number, dark: boolean) => {
    const geos = [
      [arcSlabGeometry(r - T.w / 2, r + T.w / 2, a0, a1, T.h, T.bottom), steel],
      [arcSlabGeometry(Math.min(r - s * 0.06, r + s * 0.2), Math.max(r - s * 0.06, r + s * 0.2), a0, a1, 0.025, coverY), coverMat],
    ] as const;
    for (const [geo0, m0] of geos) {
      const geo = geo0.translate(cx, 0, 0);
      if (dark) g.add(mesh(darkenInTunnel(geo, x0, R), tunnelFog(new THREE.MeshBasicMaterial({ color: (m0 as THREE.MeshStandardMaterial).color, vertexColors: true }))));
      else g.add(mesh(geo, m0));
    }
    if (dark) return;
    const n = Math.max(1, Math.floor((Math.abs(a1 - a0) * r) / 4));
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      postAt(cx + r * Math.cos(a), r * Math.sin(a), tangentYaw(a), new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(s));
    }
  };
  // Clear of the other tracks: the rail by more than its own offset from them (beside its own
  // track it's T.off from the centre, so nearer than that means it would be in another's way)
  const clear = (x: number, z: number, own: (l: CentreLine) => boolean) => others.every((l) => own(l) || distanceTo(l, x, z) > T.off + 0.5);
  /** The runs of parameter t in [t0, t1] (sampled every `step`) where `ok(t)`. */
  const runs = (t0: number, t1: number, step: number, ok: (t: number) => boolean) => {
    const out: [number, number][] = [];
    const n = Math.max(1, Math.ceil((t1 - t0) / step));
    let start: number | null = null;
    for (let i = 0; i <= n; i++) {
      const t = t0 + ((t1 - t0) * i) / n;
      if (ok(t)) start ??= t;
      else if (start !== null) {
        out.push([start, t - (t1 - t0) / n]);
        start = null;
      }
    }
    if (start !== null) out.push([start, t1]);
    return out.filter(([a, b]) => b > a);
  };
  /** Shortest piece of rail worth laying between two gaps. */
  const MIN_RUN = 5;
  // Each side's rail where it's clear; where the usual side's isn't, the other side's, if that is
  // and no platform is beside the track there (stations keep theirs on the usual side)
  const station = consist.length / 2 + RAMP_LEN + 1;
  // Round the ring
  const ownRing = (l: CentreLine) => 'ring' in l && l.ring === R;
  const ringClear = (s: number) => (a: number) => clear((R + s * T.off) * Math.cos(a), (R + s * T.off) * Math.sin(a), ownRing);
  const atStation = (a: number) => stations.some((st) => Math.abs(mod(a - st.angle + Math.PI, TAU) - Math.PI) < station / R);
  for (const s of [ringSide, -ringSide]) {
    const rr = R + s * T.off;
    const ok = s === ringSide ? ringClear(s) : (a: number) => !ringClear(ringSide)(a) && ringClear(s)(a) && !atStation(a);
    for (const [a0, a1] of runs(-Math.PI / 2, (3 * Math.PI) / 2, 0.25 / rr, ok)) if ((a1 - a0) * rr >= MIN_RUN) arc(0, rr, a0, a1, s, false);
  }
  // The lead-in: straight, from the tunnel's curve up to the junction
  const ownLead = (l: CentreLine) => 'lead' in l && l.lead === -R;
  const leadClear = (s: number) => (x: number) => clear(x, -R + s * T.off, ownLead);
  for (const s of [leadSide, -leadSide]) {
    const z = -R + s * T.off;
    const ok = s === leadSide ? leadClear(s) : (x: number) => !leadClear(leadSide)(x) && leadClear(s)(x) && Math.abs(x - homeX) > station;
    for (const [xa, xb] of runs(x0, 0, 0.25, ok)) {
      const len = xb - xa;
      if (len < MIN_RUN) continue;
      g.add(box(len, T.h, T.w, steel, (xa + xb) / 2, T.bottom + T.h / 2, z));
      g.add(box(len, 0.025, 0.26, coverMat, (xa + xb) / 2, coverY + 0.0125, z + s * 0.07));
      for (let x = xa + 2; x < xb; x += 4) postAt(x, z, 0, new THREE.Vector3(0, 0, s));
    }
  }
  // Round the tunnel's curve (its centre towards +z: +z of the lead-in is its inside)
  arc(x0, R - leadSide * T.off, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2, -leadSide as 1 | -1, true);
  for (const [list, geo] of [[posts, new THREE.BoxGeometry(0.08, coverY - 0.006 - 0.1, 0.08)], [arms, new THREE.BoxGeometry(0.08, 0.02, 0.2)]] as const) {
    if (!list.length) continue;
    const im = new THREE.InstancedMesh(geo, bracketMat, list.length);
    list.forEach((m, i) => im.setMatrixAt(i, m));
    // Spread round the whole ring, so not culled by the geometry's small bounds; too thin to
    // cast a steady shadow
    im.frustumCulled = false;
    im.castShadow = false;
    g.add(im);
  }
  return g;
}

// ---------------------------------------------------------------------------
// Overhead line (only for trains with overhead power supply)
// ---------------------------------------------------------------------------

/** Realistic maximum span between supports on straight track. */
const MAX_SPAN = 65;
/** How far a link's wire may stray from its centre between supports along it. */
const LINK_SAG = 0.3;
/** Supporting wire this far above the contact wire (the system height). */
const SYSTEM_HEIGHT = 1.4;
/** Masts stand this far from the track centre. */
const MAST_OFFSET = 3.0;

/**
 * Longest span on a curve of radius R: the wire runs straight between supports,
 * so mid-span it drifts inwards by span² / 8R. Pulled the stagger outwards at the
 * supports, it may drift to the stagger inside the centre, so span² / 8R ≤ 2·stagger.
 */
const curveSpan = (R: number) => Math.min(MAX_SPAN, Math.sqrt(16 * R * wireStagger()));

/**
 * Contact wire, supporting wire with droppers, and masts with cantilever arms over
 * the track: round the ring, along the lead-in, and (contact wire only) into the tunnel.
 */
export function buildCatenary(
  R: number,
  terrain: Terrain,
  homeX: number,
  /** Two tracks: their spacing, every track's centre line, and the near home platform's edge from the train's track. */
  two: { s: number; lines: CentreLine[]; homeNear: number } | null,
): THREE.Group {
  const steel = mat(0x8c9196, { metalness: 0.6, roughness: 0.45 });
  const wireMat = mat(0x6b5a45, { metalness: 0.5, roughness: 0.5 });
  const parts: { geo: THREE.BufferGeometry; m: THREE.Material }[] = [];
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  /** A thin cylinder between two points. */
  const rod = (a: THREE.Vector3, b: THREE.Vector3, r: number, m: THREE.Material) => {
    const len = a.distanceTo(b);
    if (len < 1e-4) return;
    const geo = new THREE.CylinderGeometry(r, r, len, 6);
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    geo.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    parts.push({ geo, m });
  };
  const messY = CONTACT_WIRE_Y + SYSTEM_HEIGHT;

  /** Wires, built once every support is known (a portal adds supports to the wires under it). */
  const wires: [THREE.Vector3[], boolean, boolean][] = [];
  /** Wire spans through support points: contact wire, plus supporting wire and droppers if `full`. */
  const buildWire = (pts: THREE.Vector3[], full: boolean, closed: boolean) => {
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      rod(a, b, 0.015, wireMat);
      if (!full) continue;
      const am = v(a.x, messY, a.z);
      const bm = v(b.x, messY, b.z);
      rod(am, bm, 0.012, wireMat);
      const drops = Math.max(2, Math.round(a.distanceTo(b) / 6));
      for (let k = 1; k < drops; k++) {
        const t = k / drops;
        const c = a.clone().lerp(b, t);
        rod(c, v(c.x, messY, c.z), 0.006, wireMat);
      }
    }
  };

  const top = messY + 0.6;
  /** A pole at (x, z), its faces square to the way it carries something (towards (tx, tz)). */
  const post = (x: number, z: number, tx: number, tz: number) =>
    parts.push({ geo: new THREE.BoxGeometry(0.22, top, 0.22).rotateY(Math.atan2(tx - x, tz - z)).translate(x, top / 2, z), m: steel });
  /** Masts, built once the portals are known (one standing in a portal's way gives way to it). */
  const masts: [number, number, THREE.Vector3][] = [];
  const mast = (mx: number, mz: number, w: THREE.Vector3) => masts.push([mx, mz, w]);
  /** A mast at (mx, mz) with a cantilever reaching over to the wire point w. */
  const buildMast = (mx: number, mz: number, w: THREE.Vector3) => {
    post(mx, mz, w.x, w.z);
    // Cantilever: an arm at the supporting wire's height, a registration arm to the
    // contact wire, and a brace
    const dx = w.x - mx;
    const dz = w.z - mz;
    const len = Math.hypot(dx, dz);
    const ux = dx / len;
    const uz = dz / len;
    const over = v(w.x + ux * 0.3, messY, w.z + uz * 0.3);
    rod(v(mx, messY, mz), over, 0.04, steel);
    rod(v(mx, CONTACT_WIRE_Y + 0.25, mz), v(w.x, CONTACT_WIRE_Y + 0.02, w.z), 0.03, steel);
    rod(v(mx, CONTACT_WIRE_Y + 0.25, mz), v(mx + ux * len * 0.6, messY, mz + uz * len * 0.6), 0.03, steel);
  };

  // Where masts may not stand
  const nearLeadIn = (x: number, z: number) => Math.abs(z + R) < MAST_OFFSET - 0.4 && x > terrain.portalX - 2 && x < 3;
  const nearRing = (x: number, z: number) => Math.abs(Math.hypot(x, z) - R) < MAST_OFFSET - 0.4;
  const onHill = (x: number, z: number) => terrain.height(x, z) > 0.3;
  const onRingPlatform = (a: number, r: number) =>
    stations.some((st) => Math.abs(mod(a - st.angle + Math.PI, TAU) - Math.PI) < (consist.length / 2 + RAMP_LEN + 1.5) / r);
  const atHome = (x: number) => Math.abs(x - homeX) < consist.length / 2 + RAMP_LEN + 1.5;
  const onHomePlatform = (x: number, z: number) => atHome(x) && z < -R && z > -R - HOME_PLATFORM_INNER - BUILDING.d - 1;
  /** (two tracks) Clear of every track. */
  const clearOfTracks = (x: number, z: number) => !two || two.lines.every((l) => distanceTo(l, x, z) > MAST_OFFSET - 0.4);
  /** On the ballast: the ring's bed (between the tracks too, with two) or the lead-in's. */
  const outerR = R + (two?.s ?? 0);
  const onBed = (x: number, z: number) =>
    (Math.hypot(x, z) > R - CLEARANCE.inner && Math.hypot(x, z) < outerR + CLEARANCE.outer) ||
    (x > terrain.curveStartX && x < 0 && z > -outerR - CLEARANCE.outer && z < -R + CLEARANCE.inner);
  /**
   * Where a portal's post can stand from (x, z) out along (ux, uz): beyond every track within
   * reach (so its beam spans them all), as near as it can.
   */
  const postOut = (x: number, z: number, ux: number, uz: number): [number, number] | null => {
    let found: [number, number] | null = null;
    for (let o = MAST_OFFSET + 16; o >= MAST_OFFSET; o -= 0.5) {
      const m: [number, number] = [x + ux * o, z + uz * o];
      if (!onHill(...m) && !onBed(...m) && (two ? clearOfTracks(...m) : !nearLeadIn(...m))) found = m;
      else if (found) break;
    }
    return found;
  };
  /** (two tracks) A mast by a platform stands just behind it, as the boards' posts do. */
  const backDepth = PLATFORM_INNER - PLATFORM_OUTER + 0.2;

  // A mast that would stand in front of a station building moves to its nearer side, so spans
  // are planned a little shorter than the limit
  const keepClear = (BUILDING.w / 2 + 1.5) / R;
  const clearOfStations = (a: number) => {
    for (const st of stations) {
      const d = mod(a - st.angle + Math.PI, TAU) - Math.PI;
      if (Math.abs(d) < keepClear) return st.angle + (d >= 0 ? keepClear : -keepClear);
    }
    return a;
  };

  /**
   * The wire and its masts for the track of ring radius r (lead-in along z = −r): round the
   * ring, along the lead-in, and (contact wire only) into the tunnel. With one track the masts
   * stand outside the ring where they can (else inside, off the platforms) and either side of
   * the lead-in; with two, each track's stand on its own outer side (`side`: +1 outside the
   * ring and towards −z of the lead-in, −1 the other way), on the platforms at stations.
   */
  const trackWire = (r: number, side: 1 | -1 | null) => {
    // Ring: as few supports as the curve allows, the wire pulled outwards at each
    const ringN = Math.ceil((TAU * r) / (curveSpan(r) * 0.75));
    /** Where a mast for the support at angle a can stand, if anywhere. */
    const ringMast = (a: number): [number, number] | null => {
      const at = (mr: number): [number, number] => [mr * Math.cos(a), mr * Math.sin(a)];
      if (side === null) {
        const out = at(r + MAST_OFFSET);
        if (!nearLeadIn(...out) && !onHill(...out)) return out;
        const inside = at(r - MAST_OFFSET);
        return !nearLeadIn(...inside) && !onRingPlatform(a, r) ? inside : null;
      }
      const platform = onRingPlatform(a, r) ? (side > 0 ? CLEARANCE.outer : PLATFORM_OUTER) + backDepth : null;
      const m = at(r + side * (platform ?? MAST_OFFSET));
      return clearOfTracks(...m) && !onHill(...m) ? m : null;
    };
    /** Failing that, a portal: a post each side, as near as one can stand, and a beam between. */
    const ringPortal = (a: number): [[number, number], [number, number]] | null => {
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const [p0, p1] = [postOut(r * c, r * s, c, s), postOut(r * c, r * s, -c, -s)];
      return p0 && p1 ? [p0, p1] : null;
    };
    // A support whose mast can't stand there moves along to the nearest place it can (the wire
    // only bends at a support), else is carried by a portal
    const nudge = (0.1 * curveSpan(r)) / r;
    const ringPts: THREE.Vector3[] = [];
    const wireAt = (a: number) => v((r + wireStagger()) * Math.cos(a), CONTACT_WIRE_Y, (r + wireStagger()) * Math.sin(a));
    for (let k = 0; k < ringN; k++) {
      const a0 = JOIN_ANGLE + (k / ringN) * TAU;
      const a = [0, 1, -1, 2, -2, 3, -3].map((j) => clearOfStations(a0 + j * nudge)).find((a) => ringMast(a));
      if (a !== undefined) {
        ringPts.push(wireAt(a));
        mast(...ringMast(a)!, ringPts[ringPts.length - 1]);
        continue;
      }
      const portal = ringPortal(clearOfStations(a0));
      if (!portal) continue;
      ringPts.push(wireAt(clearOfStations(a0)));
      portals.push(portal);
    }
    wires.push([ringPts, true, true]);
    trackWires.push([ringPts, true]);

    // Lead-in: straight, so long spans, zigzagging either side of the centre
    const leadFrom = terrain.portalX + 2;
    const leadN = Math.max(1, Math.ceil(-leadFrom / MAX_SPAN));
    const leadPts: THREE.Vector3[] = [];
    /** Where (z) a mast for the support at x can stand, if anywhere. */
    const leadMast = (x: number): number | null => {
      if (side === null) return [1, -1].map((s) => -r + s * MAST_OFFSET).find((mz) => !nearRing(x, mz) && !onHill(x, mz) && !onHomePlatform(x, mz)) ?? null;
      // (the home platforms: the near one's edge homeNear from the train's track, the far one's
      // HOME_PLATFORM_OUTER from it, beyond the outer track; clear of the building on the far one)
      const platform = atHome(x) ? (side > 0 ? HOME_PLATFORM_OUTER - (r - R) : two!.homeNear) + backDepth : null;
      if (platform !== null && side > 0 && Math.abs(x - homeX) < BUILDING.w / 2 + 1.5) return null;
      const mz = -r - side * (platform ?? MAST_OFFSET);
      return clearOfTracks(x, mz) && !onHill(x, mz) ? mz : null;
    };
    for (let k = 0; k < leadN; k++) {
      // As on the ring, a support moves along to where its mast can stand
      const x0 = leadFrom + (-leadFrom * k) / leadN;
      const x = [0, 1, -1, 2, -2, 3, -3].map((j) => x0 + j * 0.1 * MAX_SPAN).find((x) => leadMast(x) !== null);
      if (x === undefined) continue;
      const w = v(x, CONTACT_WIRE_Y, -r + (k % 2 ? 1 : -1) * wireStagger());
      leadPts.push(w);
      mast(x, leadMast(x)!, w);
    }
    // The junction end is the ring's support there, so both wires meet on its arm
    leadPts.push(ringPts[0]);
    wires.push([leadPts, true, false]);
    trackWires.push([leadPts, false]);

    // Into the tunnel: contact wire only (no room for the supporting wire), following the curve
    const tunnelPts: THREE.Vector3[] = [leadPts[0], v(terrain.curveStartX, CONTACT_WIRE_Y, -r)];
    const arcLen = TUNNEL_BEND * r;
    const steps = Math.max(2, Math.ceil(arcLen / curveSpan(r)));
    for (let k = 1; k <= steps; k++) {
      const phi = -Math.PI / 2 - (k / steps) * TUNNEL_BEND;
      tunnelPts.push(v(terrain.curveStartX + r * Math.cos(phi), CONTACT_WIRE_Y, r * Math.sin(phi)));
    }
    buildWire(tunnelPts, false, false);
    // Hung from the roof by a drop rod off a short beam
    const roofY = terrain.roof(r - R - (two ? two.s / 2 : 0)) - 0.05;
    for (const w of tunnelPts.slice(1)) {
      const out = v(w.x - terrain.curveStartX, 0, w.z).normalize().multiplyScalar(0.3);
      rod(v(w.x - out.x, roofY, w.z - out.z), v(w.x + out.x, roofY, w.z + out.z), 0.04, steel);
      rod(v(w.x, CONTACT_WIRE_Y, w.z), v(w.x, roofY, w.z), 0.02, steel);
    }
  };
  /** Portals' posts, in plan. */
  const portals: [[number, number], [number, number]][] = [];
  /** Each track's ring and lead-in wires (the ring's closed). */
  const trackWires: [THREE.Vector3[], boolean][] = [];
  /** Where wires are clamped together: the point, and the directions the wires leave it in. */
  const clamps: [THREE.Vector3, THREE.Vector3[]][] = [];
  if (two) {
    trackWire(R, -1);
    trackWire(R + two.s, 1);
  } else trackWire(R, null);

  // Each link's wire (the crossover's or a slip's): straight between supports along it, each as
  // far on as the wire can go without straying from its centre, then from the end ones each way to
  // a clamp on a track's wire: along whichever line keeps closest to the route's centre, so it
  // stays within reach of the pantograph
  for (const xo of (two?.lines ?? []).filter((l) => 'pts' in l) as { pts: [number, number][] }[]) {
    const [start, end] = [xo.pts[0], xo.pts[xo.pts.length - 1]];
    const n = xo.pts.length;
    /** The centre line at (fractional) index f along it. */
    const pointAt = (f: number): [number, number] => {
      const i = Math.min(n - 2, Math.floor(f));
      const [[x0, z0], [x1, z1]] = [xo.pts[i], xo.pts[i + 1]];
      return [x0 + (x1 - x0) * (f - i), z0 + (z1 - z0) * (f - i)];
    };
    const straight = (i: number, j: number) => {
      const [a, b] = [pointAt(i), pointAt(j)];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > MAX_SPAN) return false;
      return xo.pts.slice(Math.floor(i) + 1, Math.ceil(j)).every(([x, z]) => distanceTo({ pts: [a, b] }, x, z) < LINK_SAG);
    };
    // Where portals already up cross it (as indices along it): they can carry its wire too
    const crossings = portals.flatMap(([[ax, az], [bx, bz]]) =>
      xo.pts.slice(1).flatMap(([dx, dz], i) => {
        const [cx, cz] = xo.pts[i];
        const den = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
        if (Math.abs(den) < 1e-9) return [];
        const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / den;
        const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / den;
        return t > 0 && t < 1 && u >= 0 && u < 1 ? [i + u] : [];
      }),
    );
    // Supports, each as far on as the wire can reach straight, or at the furthest portal short of that
    const at = [0];
    const carried = new Set<number>();
    while (at[at.length - 1] < n - 1) {
      const last = at[at.length - 1];
      let j = Math.floor(last) + 1;
      while (j + 1 < n && straight(last, j + 1)) j++;
      const portal = j < n - 1 ? Math.max(...crossings.filter((c) => c > last + 1 && c <= j)) : -Infinity;
      if (portal > 0) carried.add(portal);
      at.push(portal > 0 ? portal : j);
    }
    // (a short link: one in the middle, a portal's if one crosses near it)
    const mid = crossings.find((c) => Math.abs(c - (n - 1) / 2) < n / 4);
    if (at.length === 2 && mid !== undefined) carried.add(mid);
    const inside = at.length > 2 ? at.slice(1, -1) : [mid ?? (n - 1) / 2];
    const supports = inside.map(pointAt);
    /** The route's centre at x: one track, the crossover, then the other track. */
    const centre = (x: number) => {
      if (x <= start[0]) return start[1];
      if (x >= end[0]) return end[1];
      const i = Math.min(xo.pts.length - 2, Math.floor(x - start[0]));
      const [[x0, z0], [x1, z1]] = [xo.pts[i], xo.pts[i + 1]];
      return z0 + ((z1 - z0) * (x - x0)) / (x1 - x0 || 1);
    };
    /** The clamp on the wire over the track at end [x, z] where the best line from the support [mx, mz] meets it, heading dir (±x). */
    const clampTo = ([ex, ez]: [number, number], dir: 1 | -1, [mx, mz]: [number, number]) => {
      /** A wire's spans, as indices of their first point. */
      const spans = ([pts, closed]: [THREE.Vector3[], boolean]) => Array.from({ length: pts.length - (closed ? 0 : 1) }, (_, i) => i);
      const at = (pts: THREE.Vector3[], i: number) => [pts[i], pts[(i + 1) % pts.length]];
      const off = (w: [THREE.Vector3[], boolean]) => Math.min(...spans(w).map((i) => { const [a, b] = at(w[0], i); return distanceTo({ pts: [[a.x, a.z], [b.x, b.z]] }, ex, ez); }));
      const wire = trackWires.reduce((p, q) => (off(q) < off(p) ? q : p));
      const pts = wire[0];
      /** The track's wire's z over x, its nearest to z0 (the ring's passes over twice). */
      const wireZ = (x: number, z0: number) => {
        let z = Infinity;
        for (const i of spans(wire)) {
          const [a, b] = at(pts, i);
          if ((x - a.x) * (x - b.x) > 0 || a.x === b.x) continue;
          const zi = a.z + ((x - a.x) / (b.x - a.x)) * (b.z - a.z);
          if (Math.abs(zi - z0) < Math.abs(z - z0)) z = zi;
        }
        return z;
      };
      const inLink = (x: number) => (x - ex) * dir <= 0;
      /** The route's centre: the link's, or past its end the track's (as its wire, which keeps near it). */
      const route = (x: number) => (inLink(x) ? centre(x) : wireZ(x, ez));
      // Try clamps along the track's wire near the end: the one keeping the wire closest to the
      // route, both on the line out to it and on the track's wire short of the end
      let best = { worst: Infinity, i: -1, q: v(ex, CONTACT_WIRE_Y, ez) };
      for (const i of spans(wire)) {
        const [a, b] = at(pts, i);
        const n = Math.ceil(a.distanceTo(b) / 0.5);
        for (let k = 0; k < n; k++) {
          const q = a.clone().lerp(b, k / n);
          if ((q.x - mx) * dir <= 1 || Math.hypot(q.x - ex, q.z - ez) > 40) continue;
          const line = (x: number) => mz + ((q.z - mz) * (x - mx)) / (q.x - mx);
          let worst = 0;
          for (let x = mx; (q.x - x) * dir > 0 && worst < best.worst; x += dir * 0.25) worst = Math.max(worst, Math.abs(line(x) - route(x)));
          for (let x = q.x; inLink(x) && worst < best.worst; x += dir * 0.25) worst = Math.max(worst, Math.abs(wireZ(x, centre(x)) - centre(x)));
          if (worst < best.worst) best = { worst, i, q };
        }
      }
      if (best.i < 0) return { q: best.q, along: v(1, 0, 0) };
      const [a, b] = at(pts, best.i);
      pts.splice(best.i + 1, 0, best.q);
      return { q: best.q, along: b.clone().sub(a).normalize() };
    };
    const inner = supports.map(([x, z]) => v(x, CONTACT_WIRE_Y, z));
    const [c0, c1] = [clampTo(start, -1, supports[0]), clampTo(end, 1, supports[supports.length - 1])];
    const xoPts = [c0.q, ...inner, c1.q];
    wires.push([xoPts, true, false]);
    // (the link's wire ends there: the track's runs on both ways, the link's only to one side)
    for (const [{ q, along }, o] of [[c0, inner[0]], [c1, inner[inner.length - 1]]] as const) clamps.push([q, [along, along.clone().negate(), o.clone().sub(q).normalize()]]);
    // Each support not under a portal: a mast beside it where one can stand at the usual distance
    // (clear of other masts and posts), else a portal
    const crowded = ([x, z]: [number, number]) =>
      masts.some(([mx, mz]) => Math.hypot(mx - x, mz - z) < 2) || portals.some((ends) => ends.some(([px, pz]) => Math.hypot(px - x, pz - z) < 2));
    for (const [k, [mx, mz]] of supports.entries()) {
      if (carried.has(inside[k])) continue;
      // (square to the wire there: across the line between its neighbours)
      const [p, q] = [xoPts[k], xoPts[k + 2]];
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      const [nx, nz] = [-(q.z - p.z) / len, (q.x - p.x) / len];
      const [p0, p1] = [postOut(mx, mz, nx, nz), postOut(mx, mz, -nx, -nz)];
      const near = [p0, p1].find((m) => m && Math.hypot(m[0] - mx, m[1] - mz) < MAST_OFFSET + 0.1);
      if (near && !crowded(near)) mast(...near, inner[k]);
      else if (p0 && p1) portals.push([p0, p1]);
    }
  }

  // Where two wires cross between supports they're clamped together at one point (both at the
  // contact wire's height, so a pantograph on either slides under the other)
  const meet = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    const den = (b.x - a.x) * (d.z - c.z) - (b.z - a.z) * (d.x - c.x);
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c.x - a.x) * (d.z - c.z) - (c.z - a.z) * (d.x - c.x)) / den;
    const u = ((c.x - a.x) * (b.z - a.z) - (c.z - a.z) * (b.x - a.x)) / den;
    const q = a.clone().lerp(b, t);
    const clear = (p: THREE.Vector3) => Math.hypot(p.x - q.x, p.z - q.z) > 0.3;
    return t > 0 && t < 1 && u > 0 && u < 1 && [a, b, c, d].every(clear) ? { q, t, u } : null;
  };
  for (let found = true; found; ) {
    found = false;
    search: for (let i = 0; i < wires.length; i++) {
      for (let j = i + 1; j < wires.length; j++) {
        const [p, , pClosed] = wires[i];
        const [q, , qClosed] = wires[j];
        for (let m = 0; m < p.length - (pClosed ? 0 : 1); m++) {
          for (let n = 0; n < q.length - (qClosed ? 0 : 1); n++) {
            const [a, b, c, d] = [p[m], p[(m + 1) % p.length], q[n], q[(n + 1) % q.length]];
            const hit = meet(a, b, c, d);
            if (!hit) continue;
            p.splice(m + 1, 0, hit.q);
            q.splice(n + 1, 0, hit.q);
            const [da, db] = [b.clone().sub(a).normalize(), d.clone().sub(c).normalize()];
            clamps.push([hit.q, [da, da.clone().negate(), db, db.clone().negate()]]);
            found = true;
            break search;
          }
        }
      }
    }
  }
  for (const [c, arms] of clamps) for (const d of arms) rod(c, c.clone().addScaledVector(d, 0.2), 0.03, steel);

  // Each portal's beam carries every wire passing under it, on a drop rod: a wire crossing
  // between supports gains one there
  for (const [[x0, z0], [x1, z1]] of portals) {
    post(x0, z0, x1, z1);
    post(x1, z1, x0, z0);
    rod(v(x0, top - 0.1, z0), v(x1, top - 0.1, z1), 0.06, steel);
    const [bx, bz] = [x1 - x0, z1 - z0];
    const len2 = bx * bx + bz * bz;
    /** Where the beam is along its length (0..1) above (x, z), and how far off to the side. */
    const under = (p: THREE.Vector3) => {
      const t = ((p.x - x0) * bx + (p.z - z0) * bz) / len2;
      return { t, off: ((p.x - x0) * bz - (p.z - z0) * bx) / Math.sqrt(len2) };
    };
    // A mast by a post or under the beam goes, and its support slides along the track to under the
    // beam, which carries it
    for (let i = masts.length - 1; i >= 0; i--) {
      const [mx, mz, w] = masts[i];
      const { t, off } = under(v(mx, 0, mz));
      const nearPost = Math.min(Math.hypot(mx - x0, mz - z0), Math.hypot(mx - x1, mz - z1)) < 3;
      const spanned = under(w).t > 0 && under(w).t < 1; // (else nothing would take its place)
      if (!spanned || (!nearPost && !(t > 0 && t < 1 && Math.abs(off) < 2))) continue;
      const [pts, , closed] = wires.find(([pts]) => pts.includes(w))!;
      const k = pts.indexOf(w);
      const [prev, next] = [pts[closed ? (k + pts.length - 1) % pts.length : k - 1], pts[closed ? (k + 1) % pts.length : k + 1]];
      if (!prev || !next) continue; // (a wire's end keeps its mast)
      masts.splice(i, 1);
      const d = next.clone().sub(prev);
      w.addScaledVector(d, -under(w).off / ((d.x * bz - d.z * bx) / Math.sqrt(len2)));
    }
    for (const [pts, , closed] of wires) {
      for (let i = pts.length - (closed ? 1 : 2); i >= 0; i--) {
        const [a, b] = [pts[i], pts[(i + 1) % pts.length]];
        const [ua, ub] = [under(a), under(b)];
        if (Math.sign(ua.off) === Math.sign(ub.off) || Math.abs(ua.off) < 0.3 || Math.abs(ub.off) < 0.3) continue;
        const q = a.clone().lerp(b, ua.off / (ua.off - ub.off));
        const t = under(q).t;
        if (t > 0 && t < 1) pts.splice(i + 1, 0, q);
      }
      for (const p of pts) {
        const { t, off } = under(p);
        if (t > 0 && t < 1 && Math.abs(off) < 0.3) rod(v(p.x, CONTACT_WIRE_Y, p.z), v(p.x, top - 0.1, p.z), 0.02, steel);
      }
    }
  }
  for (const m of masts) buildMast(...m);
  for (const w of wires) buildWire(...w);

  // Merge into one mesh per material
  const group = new THREE.Group();
  for (const m of [steel, wireMat]) {
    const geos = parts.filter((p) => p.m === m).map((p) => p.geo.toNonIndexed());
    if (!geos.length) continue;
    const merged = mergeGeometries(geos.map((g) => { g.deleteAttribute('uv'); return g; }))!;
    const meshObj = new THREE.Mesh(merged, m);
    meshObj.castShadow = m === steel;
    group.add(meshObj);
  }
  return group;
}
