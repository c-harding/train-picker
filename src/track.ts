import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Terrain, trackShade, tunnelFog } from './terrain';
import { arcSlabGeometry, box, mat, mesh, mod, TAU } from './util';
import { CONTACT_WIRE_Y, RAIL_H, RAIL_TOP, RAIL_W, RAIL_Y, THIRD_RAIL } from './railway';
import { consist } from './trains/consist';
import { state } from './state';
import { STILL } from './scene';
import { CLEARANCE, HOME_PLATFORM_INNER, TRACKS, HOME_PLATFORM_OUTER, JOIN_ANGLE, PLATFORM_INNER, PLATFORM_OUTER, JUNCTION_END, junctionStart, RAMP_LEN, sharedTimbersFrom, SLEEPER_PITCH, tangentYaw, CROSSOVER_RADIUS } from './layout';
import { BUILDING, stations } from './stations';
import { DEBUG } from './debug';
import { FLANGEWAY, type JunctionRail, layJunction } from './junction';

type V = [number, number];

/** A curved rail of radius r between angles a0..a1 (about the origin), with the rectangular cross-section. */
const railArc = (r: number, a0: number, a1: number) =>
  arcSlabGeometry(r - RAIL_W / 2, r + RAIL_W / 2, a0, a1, RAIL_H, RAIL_Y - RAIL_H / 2);
export const BLADE_LEN = 4.92;
/**
 * A turnout's blade length for a diverging curve of radius R: its heel, where it pivots, must be
 * where the curve's outer rail has drawn a rail width and a flangeway clear of the straight's (so
 * it's clear of the stock rail beside it), never shorter than BLADE_LEN.
 */
export const bladeLength = (R: number) => {
  const r = R + consist.halfGauge;
  return Math.max(BLADE_LEN, Math.sqrt(r * r - (r - RAIL_W - FLANGEWAY) ** 2));
};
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

export function buildSleepers(R: number, leadStart: number, outer: { R2: number; link: Link | null } | null): THREE.InstancedMesh {
  const L = consist.sleeperLen;
  const dummy = new THREE.Object3D();
  const matrices: THREE.Matrix4[] = [];
  const add = (x: number, z: number, yaw: number, len: number) => {
    dummy.position.set(x, 0.144, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1, len);
    dummy.updateMatrix();
    matrices.push(dummy.matrix.clone());
  };
  // The ring tracks, each from where it joins the junction's timbers: the train's where it
  // nears its lead-in, the outer one where it nears the train's lead-in (before crossing it)
  const rings = [{ r: R, from: junctionStart(R) }, ...(outer ? [{ r: outer.R2, from: sharedTimbersFrom(outer.R2, R) }] : [])];
  const x0 = junctionStart(R); // the grid's anchor
  const xLast = x0 + Math.floor((JUNCTION_END - x0) / SLEEPER_PITCH) * SLEEPER_PITCH;

  // Lead-in and junction: at each sleeper, the tracks' centres, merged where their sleepers would touch
  for (let x = xLast; x > leadStart + 0.205; x -= SLEEPER_PITCH) {
    const zs = [-R];
    if (outer) {
      zs.push(-outer.R2);
      if (outer.link && x > outer.link.from && x < outer.link.to) zs.push(outer.link.z(x));
    }
    for (const { r, from } of rings) if (x > from - 1e-6) zs.push(-Math.sqrt(r * r - x * x)); // (x is stepped there: allow for rounding)
    zs.sort((a, b) => a - b);
    let lo = zs[0] - L / 2;
    let hi = zs[0] + L / 2;
    for (const z of [...zs.slice(1), Infinity]) {
      if (z - L / 2 - hi < SLEEPER_GAP) {
        hi = Math.max(hi, z + L / 2);
        continue;
      }
      add(x, (lo + hi) / 2, 0, hi - lo);
      lo = z - L / 2;
      hi = z + L / 2;
    }
  }

  // Rings: radial sleepers, except where the junction's square ones take over
  const rightLimit = xLast + SLEEPER_PITCH;
  for (const { r, from } of rings) {
    const firstSquare = x0 + Math.ceil((from - x0) / SLEEPER_PITCH) * SLEEPER_PITCH;
    const leftLimit = firstSquare - SLEEPER_PITCH;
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
    for (const a of angles) add(r * Math.cos(a), r * Math.sin(a), tangentYaw(a), L);
    for (const [from, to] of [[aL - nearL, aL], [aR + nearR, aR]]) {
      const anchor = angles.reduce((p, a) => (Math.abs(a - from) < Math.abs(p - from) ? a : p));
      const n = Math.max(1, Math.round(Math.abs(to - anchor) / step));
      for (let k = 1; k <= n; k++) {
        const a = anchor + ((to - anchor) * k) / n;
        add(r * Math.cos(a), r * Math.sin(a), (1 - k / (n + 1)) * ((3 * Math.PI) / 2 - a), L); // (radial: 3π/2 − a here; the one by the square ones already turned a step)
      }
    }
  }

  const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(SLEEPER_W, 0.205, 1), mat(0x6b4a2f), matrices.length);
  matrices.forEach((m, i) => sleepers.setMatrixAt(i, m));
  sleepers.castShadow = true;
  sleepers.receiveShadow = true;
  sleepers.computeBoundingSphere();
  return sleepers;
}

const railMatOnce = () => polishedTops(plainRailMat());
/** The rails' steel without the bright top: for guard rails (wing and check rails), which wheels don't wear bright. */
const plainRailMat = () => mat(0x9aa3ab, { metalness: 0.8, roughness: 0.35 });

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

/** The plan of everything a blade (its outline, heel first) sweeps through between closed and open (its yaw turned by openYaw about its heel). */
function bladeSweep(path: V[], outline: V[], openYaw: number): V[][] {
  const [hx, hz] = path[0];
  return [0, 0.25, 0.5, 0.75, 1].map((k) => {
    const [c, s] = [Math.cos(k * openYaw), Math.sin(k * openYaw)];
    return outline.map(([x, z]): V => [hx + (x - hx) * c + (z - hz) * s, hz - (x - hx) * s + (z - hz) * c]);
  });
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
  /** The track's centre line. */
  z: number;
  /** Which side of it the motor is (±z). */
  motorSide: 1 | -1;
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
 * and the motor.
 */
interface Switch {
  points: Points;
  rest: () => number;
  picked: number | null;
  motor: THREE.Mesh;
}
let layoutSwitches: Switch[] = [];

/**
 * A turnout's switch: blades along rails a (the straight route) and b (the diverging route) from
 * their toe at toeX back `bladeLen` towards `back` (±1 in x), each opening towards its own track's
 * middle; the stretcher bar and the point motor on side `motorSide` of the track centred on z.
 * Returns it with the plan the blades sweep through.
 */
function buildSwitch(a: JunctionRail, b: JunctionRail, toeX: number, back: 1 | -1, z: number, motorSide: 1 | -1, bladeLen: number, railMat: THREE.Material): { group: THREE.Group; motor: THREE.Mesh; points: Points; sweep: V[][] } {
  const g = new THREE.Group();
  const path = (r: JunctionRail) => Array.from({ length: 49 }, (_, i): V => {
    const x = toeX + back * bladeLen * (1 - i / 48);
    return [x, r.z(x)];
  });
  const [pa, pb] = [path(a), path(b)];
  // (each blade lies against the other route's rail on its side: the other blade rail's partner)
  const [oa, ob] = [bladeOutline(a, b.partner!, pa), bladeOutline(b, a.partner!, pb)];
  const [ba, bb] = [makeBlade(pa, oa, [0, a.flange], railMat), makeBlade(pb, ob, [0, b.flange], railMat)];
  g.add(ba.pivot, bb.pivot);
  const hg = consist.halfGauge;
  const steel = mat(0x4d5656, { metalness: 0.5, roughness: 0.5 });
  const barX = toeX + back * BAR_FROM_TOE;
  const bar = box(0.123, 0.082, 2 * hg, steel, barX, 0.267, z);
  const rod = box(0.103, 0.082, 1.23, steel, barX, 0.267, z);
  const motor = box(1.025, 0.615, 0.718, mat(0x7f8c8d), barX, 0.308, z + motorSide * (hg + 1.538));
  g.add(bar, rod, motor);
  const [x0, x1] = [Math.min(toeX, toeX + back * bladeLen), Math.max(toeX, toeX + back * bladeLen)];
  const red = DEBUG.has('red-rail') ? ([redRoute(a, x0, x1), redRoute(b, x0, x1)] as [THREE.Object3D, THREE.Object3D]) : null;
  if (red) g.add(...red);
  return { group: g, motor, points: { a: ba, b: bb, bar, rod, z, motorSide, aOpen: a.flange, bladeLen, k: 0, red }, sweep: [...bladeSweep(pa, oa, ba.openYaw), ...bladeSweep(pb, ob, bb.openYaw)] };
}

/** (?debug=red-rail) The red flange space along the route of rail r and its partner, from x0 to x1 (see buildRedRails). */
function redRoute(r: JunctionRail, x0: number, x1: number): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  for (const q of [r, r.partner!]) {
    const n = Math.max(1, Math.ceil((x1 - x0) / 0.25));
    const o = q.flange * (RAIL_W / 2 + FLANGEWAY / 2);
    const at = (x: number): V => {
      const k = (q.z(x + 1e-4) - q.z(x - 1e-4)) / 2e-4;
      const l = Math.hypot(1, k);
      return [x - (k * o) / l, q.z(x) + o / l];
    };
    for (let i = 0; i < n; i++) {
      const [[xa, za], [xb, zb]] = [at(x0 + ((x1 - x0) * i) / n), at(x0 + ((x1 - x0) * (i + 1)) / n)];
      parts.push(new THREE.BoxGeometry(Math.hypot(xb - xa, zb - za), RED_H, FLANGEWAY).rotateY(Math.atan2(-(zb - za), xb - xa)).translate((xa + xb) / 2, RED_BOTTOM + RED_H / 2, (za + zb) / 2));
    }
  }
  const m = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshBasicMaterial({ color: 0xff0000 }));
  parts.forEach((p) => p.dispose());
  return m;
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
export function buildJunction(R: number, leadStart: number, outer: { R2: number; crossover: { from: number; to: number } | null } | null): THREE.Group {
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
  const xr2 = outer ? ringFrom(R2, Math.min(crossingX(R2), -Math.sqrt((R2 + hg) ** 2 - (R - hg) ** 2))) : Infinity;
  const crossover = outer?.crossover ?? null;
  const xw = Math.max(leadStart, Math.min(xr1, xr2, crossover ? crossover.from - 1 : Infinity));
  const xEnd = 0.5; // (the rings a little past the toes)
  const Rc = CROSSOVER_RADIUS;
  const bc = bladeLength(Rc);

  const b1 = bladeLength(R);
  const A1 = add(line(-R + hg), xw, 0, -1, [[-b1, 0]]);
  const S1 = add(line(-R - hg), xw, 0, 1, crossover ? [[crossover.from, crossover.from + bc]] : []);
  const O1 = add(circle(0, 0, R + hg, true), xr1, xEnd, 1, [[-b1, 0]]);
  const I1 = add(circle(0, 0, R - hg, true), xr1, xEnd, -1);
  pair(A1, S1);
  pair(O1, I1);
  const switches = [{ ...buildSwitch(A1, O1, 0, -1, -R, TRACKS === 2 ? 1 : -1, b1, railMat), rest: pointsTarget }];
  const plain: { z: number }[] = [{ z: -R + hg }, { z: -R - hg }];
  const rings = [R + hg, R - hg].map((r) => ({ r, from: xr1 }));
  if (outer) {
    const b2 = bladeLength(R2);
    const A2 = add(line(-R2 + hg), xw, 0, -1, [[-b2, 0], ...(crossover ? [[crossover.to - bc, crossover.to] as [number, number]] : [])]);
    const S2 = add(line(-R2 - hg), xw, 0, 1);
    const O2 = add(circle(0, 0, R2 + hg, true), xr2, xEnd, 1, [[-b2, 0]]);
    const I2 = add(circle(0, 0, R2 - hg, true), xr2, xEnd, -1);
    pair(A2, S2);
    pair(O2, I2);
    switches.push({ ...buildSwitch(A2, O2, 0, -1, -R2, -1, b2, railMat), rest: () => 1 });
    plain.push({ z: -R2 + hg }, { z: -R2 - hg });
    rings.push(...[R2 + hg, R2 - hg].map((r) => ({ r, from: xr2 })));
    if (crossover) {
      // Two curves reversing halfway: leaving the train's track outwards, arriving on the outer one
      const { from, to } = crossover;
      const mid = (from + to) / 2;
      const rail = (o: number) => (x: number) => (x < mid ? circle(from, -R - Rc, Rc + o, false)(x) : circle(to, -R2 + Rc, Rc - o, true)(x));
      const Xp = add(rail(hg), from, to, -1, [[from, from + bc]]);
      const Xm = add(rail(-hg), from, to, 1, [[to - bc, to]]);
      pair(Xp, Xm);
      switches.push({ ...buildSwitch(S1, Xp, from, 1, -R, 1, bc, railMat), rest: () => 0 });
      switches.push({ ...buildSwitch(A2, Xm, to, -1, -R2, -1, bc, railMat), rest: () => 0 });
    }
  }
  layoutSwitches = switches.map(({ group, points: p, rest, motor }) => {
    g.add(group);
    setPoints(p, rest());
    return { points: p, rest, picked: null, motor };
  });
  const laid = layJunction(rails, switches.flatMap((s) => s.sweep));
  g.add(mesh(laid.rails, railMat), mesh(laid.guards, plainRailMat()), mesh(laid.plates, railMat));
  // Elsewhere: the lead-ins up to the junction, and the rings round from it
  if (xw > leadStart) for (const { z } of plain) g.add(box(xw - leadStart, RAIL_H, RAIL_W, railMat, (leadStart + xw) / 2, RAIL_Y, z));
  for (const { r, from } of rings) g.add(mesh(railArc(r, -Math.acos(xEnd / r), -Math.acos(from / r) + TAU), railMat));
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
 * With two tracks, the link that lets a train cross between them (the crossover): its centre
 * line z(x) from x = from to x = to, and where its blades' heels are at either end.
 */
export interface Link {
  from: number;
  to: number;
  z: (x: number) => number;
  heels: [number, number];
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
export function buildRedRails(R: number, leadStart: number, outer: { R2: number; link: Link | null } | null): THREE.Group {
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
  // Where the junction's blades' heels are: a blade's length behind the toe on the straight, and on the ring
  const heelAngle = (r: number) => JOIN_ANGLE - Math.asin(bladeLength(r) / (r + consist.halfGauge));
  // Each track: its ring and lead-in, and round the tunnel's curve; up to the blades of its
  // points, and of the crossover's (on the lead-ins, between its toe and heel at each end)
  const link = outer?.link ?? null;
  g.add(arc(0, 0, R, JOIN_ANGLE, heelAngle(R) + TAU));
  if (link) g.add(line(-R, leadStart, link.from), line(-R, link.heels[0], -bladeLength(R)));
  else g.add(line(-R, leadStart, -bladeLength(R)));
  g.add(arc(leadStart, 0, R, -Math.PI, -Math.PI / 2));
  if (outer) {
    const { R2 } = outer;
    g.add(arc(0, 0, R2, JOIN_ANGLE, heelAngle(R2) + TAU));
    if (link) g.add(line(-R2, leadStart, link.heels[1]), line(-R2, link.to, -bladeLength(R2)));
    else g.add(line(-R2, leadStart, -bladeLength(R2)));
    g.add(arc(leadStart, 0, R2, -Math.PI, -Math.PI / 2));
    if (link) {
      const [x0, x1] = link.heels;
      const n = Math.max(1, Math.ceil((x1 - x0) / 0.25));
      const parts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < n; i++) {
        const xa = x0 + ((x1 - x0) * i) / n;
        const xb = x0 + ((x1 - x0) * (i + 1)) / n;
        const [za, zb] = [link.z(xa), link.z(xb)];
        const len = Math.hypot(xb - xa, zb - za);
        const [nx, nz] = [-(zb - za) / len, (xb - xa) / len]; // (sideways)
        for (const o of [-d, d]) {
          parts.push(
            new THREE.BoxGeometry(len, H, W)
              .rotateY(Math.atan2(-(zb - za), xb - xa))
              .translate((xa + xb) / 2 + nx * o, bottom + H / 2, (za + zb) / 2 + nz * o),
          );
        }
      }
      g.add(new THREE.Mesh(mergeGeometries(parts)!, material));
    }
  }
  return g;
}

/** Points are set for the lead-in until the whole train has passed the toe. */
const pointsTarget = () => (state.s - consist.tail > 0.615 ? 1 : 0);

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
  bar.position.z = p.z + shift;
  rod.position.z = p.z + shift + p.motorSide * (consist.halfGauge + 0.615);
}

/** Moves every switch towards its setting: 0.6 s to throw (at once in still mode). A trip sets them all back to rest. */
export function updatePoints(dt: number): void {
  for (const sw of layoutSwitches) {
    if (state.run) sw.picked = null;
    const target = sw.picked ?? sw.rest();
    const k = sw.points.k;
    if (k === target) continue;
    const step = STILL ? 1 : dt / 0.6;
    setPoints(sw.points, target > k ? Math.min(target, k + step) : Math.max(target, k - step));
  }
}

/**
 * The switch whose motor's top `ray` hits first, if any; with `throwIt`, and the train standing,
 * its points are thrown the other way.
 */
export function pointsUnder(ray: THREE.Raycaster, throwIt: boolean): boolean {
  const hit = ray.intersectObjects(layoutSwitches.map((sw) => sw.motor), false)[0];
  if (!hit || !hit.face || hit.face.normal.clone().transformDirection(hit.object.matrixWorld).y < 0.9) return false;
  const sw = layoutSwitches.find((s) => s.motor === hit.object)!;
  if (throwIt && !state.run) sw.picked = (sw.picked ?? sw.rest()) > 0.5 ? 0 : 1;
  return true;
}

/**
 * How lit a point inside the tunnel is: full light at the start of the curve,
 * fading to near-black a few units in (matching the stone lining). Shadows only
 * block the sun, not the sky light, so the darkness has to be painted on.
 */
function tunnelLight(x: number, z: number, x0: number, R: number): number {
  const phi = Math.atan2(z, x - x0); // -π/2 at the start of the curve, -π at the end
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
 * Sleepers and rails round the 90° curve inside the tunnel (centre (x0, 0), radius R), and the
 * bed between radii `bed` if given (one bed under both tracks).
 */
export function buildTunnelTrack(R: number, x0: number, bed: [number, number] | null): THREE.Group {
  const g = new THREE.Group();
  if (bed) {
    // World angles -π..-π/2 about (x0, 0); RingGeometry's θ maps to world -θ once laid flat.
    const ballastGeo = new THREE.RingGeometry(bed[0], bed[1], Math.ceil((Math.PI / 2) * bed[1] / 0.513), 4, Math.PI / 2, Math.PI / 2) // (fine enough for the fade)
      .rotateX(-Math.PI / 2)
      .translate(x0, 0.062, 0);
    const ballast = new THREE.Mesh(
      darkenInTunnel(ballastGeo, x0, R),
      tunnelFog(mat(0x9a8f80, { roughness: 1, vertexColors: true })),
    );
    ballast.visible = !DEBUG.has('no-ballast');
    g.add(ballast);
  }

  const count = Math.floor(((Math.PI / 2) * R) / SLEEPER_PITCH);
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
    const rail = railArc(r, -Math.PI, -Math.PI / 2).translate(x0, 0, 0);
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
export function buildThirdRail(R: number, x0: number, ringSide: 1 | -1, leadSide: 1 | -1, others: CentreLine[]): THREE.Group {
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
  // Round the ring
  const rr = R + ringSide * T.off;
  const ownRing = (l: CentreLine) => 'ring' in l && l.ring === R;
  for (const [a0, a1] of runs(-Math.PI / 2, (3 * Math.PI) / 2, 0.25 / rr, (a) => clear(rr * Math.cos(a), rr * Math.sin(a), ownRing))) {
    if ((a1 - a0) * rr >= MIN_RUN) arc(0, rr, a0, a1, ringSide, false);
  }
  // The lead-in: straight, from the tunnel's curve up to the junction
  const z = -R + leadSide * T.off;
  const ownLead = (l: CentreLine) => 'lead' in l && l.lead === -R;
  for (const [xa, xb] of runs(x0, 0, 0.25, (x) => clear(x, z, ownLead))) {
    const len = xb - xa;
    if (len < MIN_RUN) continue;
    g.add(box(len, T.h, T.w, steel, (xa + xb) / 2, T.bottom + T.h / 2, z));
    g.add(box(len, 0.025, 0.26, coverMat, (xa + xb) / 2, coverY + 0.0125, z + leadSide * 0.07));
    for (let x = xa + 2; x < xb; x += 4) postAt(x, z, 0, new THREE.Vector3(0, 0, leadSide));
  }
  // Round the tunnel's curve (its centre towards +z: +z of the lead-in is its inside)
  arc(x0, R - leadSide * T.off, -Math.PI, -Math.PI / 2, -leadSide as 1 | -1, true);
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

/** Contact wire zigzag either side of the track centre at the supports. */
const STAGGER = 0.4;
/** Realistic maximum span between supports on straight track. */
const MAX_SPAN = 65;
/** Supporting wire this far above the contact wire (the system height). */
const SYSTEM_HEIGHT = 1.4;
/** Masts stand this far from the track centre. */
const MAST_OFFSET = 3.0;

/**
 * Longest span on a curve of radius R: the wire runs straight between supports,
 * so mid-span it drifts inwards by span² / 8R. Pulled STAGGER outwards at the
 * supports, it may drift to STAGGER inside the centre, so span² / 8R ≤ 2·STAGGER.
 */
const curveSpan = (R: number) => Math.min(MAX_SPAN, Math.sqrt(16 * R * STAGGER));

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
  const post = (x: number, z: number) => parts.push({ geo: new THREE.BoxGeometry(0.22, top, 0.22).translate(x, top / 2, z), m: steel });
  /** Masts, built once the portals are known (one standing in a portal's way gives way to it). */
  const masts: [number, number, THREE.Vector3][] = [];
  const mast = (mx: number, mz: number, w: THREE.Vector3) => masts.push([mx, mz, w]);
  /** A mast at (mx, mz) with a cantilever reaching over to the wire point w. */
  const buildMast = (mx: number, mz: number, w: THREE.Vector3) => {
    post(mx, mz);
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
  /** (two tracks) A mast on a platform stands halfway back across it. */
  const halfDepth = (PLATFORM_INNER - PLATFORM_OUTER) / 2;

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
      const platform = onRingPlatform(a, r) ? (side > 0 ? CLEARANCE.outer : PLATFORM_OUTER) + halfDepth : null;
      const m = at(r + side * (platform ?? MAST_OFFSET));
      return clearOfTracks(...m) && !onHill(...m) ? m : null;
    };
    /** Failing that, a portal: a post each side, as near as one can stand, and a beam between. */
    const ringPortal = (a: number): [[number, number], [number, number]] | null => {
      const fits = (m: [number, number]) => !onHill(...m) && (two ? clearOfTracks(...m) : !nearLeadIn(...m));
      const reach = (dir: 1 | -1) => Array.from({ length: 16 }, (_, i): [number, number] => [(r + dir * (MAST_OFFSET + i)) * Math.cos(a), (r + dir * (MAST_OFFSET + i)) * Math.sin(a)]).find(fits);
      const [p0, p1] = [reach(1), reach(-1)];
      return p0 && p1 ? [p0, p1] : null;
    };
    // A support whose mast can't stand there moves along to the nearest place it can (the wire
    // only bends at a support), else is carried by a portal
    const nudge = (0.1 * curveSpan(r)) / r;
    const ringPts: THREE.Vector3[] = [];
    const wireAt = (a: number) => v((r + STAGGER) * Math.cos(a), CONTACT_WIRE_Y, (r + STAGGER) * Math.sin(a));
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

    // Lead-in: straight, so long spans, zigzagging either side of the centre
    const leadFrom = terrain.portalX + 2;
    const leadN = Math.max(1, Math.ceil(-leadFrom / MAX_SPAN));
    const leadPts: THREE.Vector3[] = [];
    /** Where (z) a mast for the support at x can stand, if anywhere. */
    const leadMast = (x: number): number | null => {
      if (side === null) return [1, -1].map((s) => -r + s * MAST_OFFSET).find((mz) => !nearRing(x, mz) && !onHill(x, mz) && !onHomePlatform(x, mz)) ?? null;
      // (the home platforms: the near one's edge homeNear from the train's track, the far one's
      // HOME_PLATFORM_OUTER from it, beyond the outer track; clear of the building on the far one)
      const platform = atHome(x) ? (side > 0 ? HOME_PLATFORM_OUTER - (r - R) : two!.homeNear) + halfDepth : null;
      if (platform !== null && side > 0 && Math.abs(x - homeX) < BUILDING.w / 2 + 1.5) return null;
      const mz = -r - side * (platform ?? MAST_OFFSET);
      return clearOfTracks(x, mz) && !onHill(x, mz) ? mz : null;
    };
    for (let k = 0; k < leadN; k++) {
      // As on the ring, a support moves along to where its mast can stand
      const x0 = leadFrom + (-leadFrom * k) / leadN;
      const x = [0, 1, -1, 2, -2, 3, -3].map((j) => x0 + j * 0.1 * MAX_SPAN).find((x) => leadMast(x) !== null);
      if (x === undefined) continue;
      const w = v(x, CONTACT_WIRE_Y, -r + (k % 2 ? 1 : -1) * STAGGER);
      leadPts.push(w);
      mast(x, leadMast(x)!, w);
    }
    // The junction end is the ring's support there, so both wires meet on its arm
    leadPts.push(ringPts[0]);
    wires.push([leadPts, true, false]);
    leadWires.push([r, leadPts]);

    // Into the tunnel: contact wire only (no room for the supporting wire), following the curve
    const tunnelPts: THREE.Vector3[] = [leadPts[0], v(terrain.curveStartX, CONTACT_WIRE_Y, -r)];
    const arcLen = (Math.PI / 2) * r;
    const steps = Math.max(2, Math.ceil(arcLen / curveSpan(r)));
    for (let k = 1; k <= steps; k++) {
      const phi = -Math.PI / 2 - (k / steps) * (Math.PI / 2);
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
  /** Each track's lead-in wire, by ring radius. */
  const leadWires: [number, THREE.Vector3[]][] = [];
  /** Where wires are clamped together: the point, and each wire's direction there. */
  const clamps: [THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [];
  if (two) {
    trackWire(R, -1);
    trackWire(R + two.s, 1);
  } else trackWire(R, null);

  // The crossover's wire: straight from its middle, where a portal carries it, each way to a
  // clamp on a track's wire: along whichever line through the middle keeps closest to the
  // crossover's centre, so it stays within reach of the pantograph
  const xo = two?.lines.find((l) => 'pts' in l) as { pts: [number, number][] } | undefined;
  if (xo) {
    const [start, end] = [xo.pts[0], xo.pts[xo.pts.length - 1]];
    const [mx, mz] = xo.pts[xo.pts.length >> 1];
    /** The route's centre at x: one track, the crossover, then the other track. */
    const centre = (x: number) => {
      if (x <= start[0]) return start[1];
      if (x >= end[0]) return end[1];
      const i = Math.min(xo.pts.length - 2, Math.floor(x - start[0]));
      const [[x0, z0], [x1, z1]] = [xo.pts[i], xo.pts[i + 1]];
      return z0 + ((z1 - z0) * (x - x0)) / (x1 - x0 || 1);
    };
    /** The clamp on the wire over the track at z where the best line from the middle meets it, heading dir (±x). */
    const clampTo = (z: number, dir: 1 | -1) => {
      const [, pts] = leadWires.reduce((p, q) => (Math.abs(q[0] + z) < Math.abs(p[0] + z) ? q : p));
      const slope0 = (z - mz) / ((dir > 0 ? end[0] : start[0]) - mx);
      let best: { worst: number; i: number; q: THREE.Vector3 } | null = null;
      for (let k = 0.5; k <= 2; k += 0.02) {
        const line = (x: number) => mz + slope0 * k * (x - mx);
        // where the line meets the wire, going from the middle
        for (let i = 0; i + 1 < pts.length; i++) {
          const [a, b] = [pts[i], pts[i + 1]];
          const [fa, fb] = [a.z - line(a.x), b.z - line(b.x)];
          if (fa * fb > 0) continue;
          const q = a.clone().lerp(b, fa / (fa - fb));
          if ((q.x - mx) * dir <= 0) continue;
          let worst = 0;
          for (let x = mx; (q.x - x) * dir > 0; x += dir * 0.25) worst = Math.max(worst, Math.abs(line(x) - centre(x)));
          if (!best || worst < best.worst) best = { worst, i, q };
        }
      }
      pts.splice(best!.i + 1, 0, best!.q);
      return best!.q;
    };
    const xoPts = [clampTo(start[1], -1), v(mx, CONTACT_WIRE_Y, mz), clampTo(end[1], 1)];
    wires.push([xoPts, true, false]);
    for (const [c, o] of [[xoPts[0], xoPts[1]], [xoPts[2], xoPts[1]]]) clamps.push([c, v(1, 0, 0), o.clone().sub(c).normalize()]);
    const reach = (dir: 1 | -1) => Array.from({ length: 24 }, (_, i): [number, number] => [mx, mz + dir * (MAST_OFFSET + i / 2)]).find((m) => clearOfTracks(...m) && !onHill(...m));
    const [p0, p1] = [reach(1), reach(-1)];
    if (p0 && p1) portals.push([p0, p1]);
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
            clamps.push([hit.q, b.clone().sub(a).normalize(), d.clone().sub(c).normalize()]);
            found = true;
            break search;
          }
        }
      }
    }
  }
  for (const [c, da, db] of clamps) for (const d of [da, db]) rod(c.clone().addScaledVector(d, -0.2), c.clone().addScaledVector(d, 0.2), 0.03, steel);

  // Each portal's beam carries every wire passing under it, on a drop rod: a wire crossing
  // between supports gains one there
  for (const [[x0, z0], [x1, z1]] of portals) {
    post(x0, z0);
    post(x1, z1);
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
