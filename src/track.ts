import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Terrain, trackShade, tunnelFog } from './terrain';
import { arcSlabGeometry, box, mat, mesh, mod, TAU } from './util';
import { CENTRE_RAIL, CONTACT_WIRE_Y, POSITIVE_RAIL, FLANGEWAY, RAIL_H, RAIL_TOP, RAIL_W, RAIL_Y, THIRD_RAIL } from './railway';
import { wireStagger } from './trains/kit/pantograph';
import { consist } from './trains/consist';
import { state } from './state';
import { STILL } from './scene';
import { bladeLength, scissorsBladeLength, grassTrack, GROUND_Y, LEAD_BED_TOP, ROAD_Y, JUNCTION_LINK, loopReach, scissorsOffset, OUTER_PLATFORM_EDGE, type Slip, slipZ, CLEARANCE, HOME_PLATFORM_INNER, TRACKS, HOME_PLATFORM_OUTER, PLATFORM_INNER, PLATFORM_OUTER, JUNCTION_END, junctionStart, sharedTimbersFrom, RAMP_LEN, runTrack, SLEEPER, SLEEPER_PITCH, tangentYaw, CROSSOVER_RADIUS, TUNNEL_BEND } from './layout';
import { BUILDING, stations } from './stations';
import { DEBUG } from './debug';
import { loopDAt, loopLength, loopNearest, loopOut, loopParts, loopPoint, loopRadius, loopShape, loopSlabGeometry, loopTrackLength, STRAIGHT_STATIONS } from './loop';
import { GROOVE_FLOOR, GROOVE_Y, GUARD_H, GUARD_OFF, GUARD_W, type JunctionRail, layJunction } from './junction';
import { tramStops } from './tramStop';

type V = [number, number];

/** (grass track) The grooves' insides: the rails' steel, a little darker (its floor and walls lit apart, so it reads as a slot). */
const GROOVE_COLOR = 0x4a5056;
/**
 * (grass track) A groove: a box from its floor up to its opening just over the grass, drawn twice.
 * Its top, after everything else at its place, marks the screen where its opening shows (stencil
 * 1, drawing nothing); then its inside (seen from within: its floor and walls) is drawn there over
 * whatever hid it, the grass included: each part of the opening shows one of them, so the order
 * among them doesn't matter.
 */
const grooveMask = () => new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
const grooveInside = () => mat(GROOVE_COLOR, { roughness: 0.6, metalness: 0.3, side: THREE.BackSide, depthTest: false, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.EqualStencilFunc });
function grooveMeshes(geo: THREE.BufferGeometry): THREE.Object3D[] {
  const [mask, inside] = [new THREE.Mesh(geo, grooveMask()), new THREE.Mesh(geo, grooveInside())];
  mask.renderOrder = 1;
  inside.renderOrder = 2;
  for (const m of [mask, inside]) m.castShadow = m.receiveShadow = false;
  return [mask, inside];
}
/** (grass track) How deep a plain guard rail reaches below the rails' tops: only its top shows over the grass. */
const GUARD_DEPTH = 0.05;
/** How far plain rails run on into the junction's where they meet (see buildJunction). */
const JOIN_OVERLAP = 0.01;
/** A curved rail of radius r between angles a0..a1 (about the origin), with the rectangular cross-section. */
const railArc = (r: number, a0: number, a1: number) =>
  arcSlabGeometry(r - RAIL_W / 2, r + RAIL_W / 2, a0, a1, RAIL_H, RAIL_Y - RAIL_H / 2);
/** (a railway's) How far the toe of an open blade stands off from its stock rail. */
const RAIL_THROW = 0.226;
/** (grass track) The most a tram's blade toe opens: half as much again as a flangeway. */
const TRAM_THROW = 1.5 * FLANGEWAY;

/**
 * The junction is built about the centre of the loop's corner behind the points (the circle's
 * centre): its tracks' curves there are circles about the origin, radius R for the train's track,
 * and its lead-ins run along z = −R. Ahead of the toe (x > 0) the loop is a straight along the
 * lead-in's line with straight stations. The junction's frame is moved by this much in z, to
 * where the loop is.
 */
const junctionShift = (R: number) => R - state.radius;
/** z of a loop track of radius r (in the junction's frame) at x near the toe: on its corner behind it, ahead the corner or the straight. */
const ringZ = (r: number, x: number) => (x > 0 && STRAIGHT_STATIONS ? -r : -Math.sqrt(r * r - x * x));
/**
 * A line laid round the loop off(d) out from the train's track, from d0 to d1 round from the points,
 * in the junction's frame (built about a corner of radius R: see junctionShift): its z at x (x along
 * the lead-in's line: level with d, it only grows along it this near the points), and its x level
 * with d.
 */
export function loopLine(R: number, off: (d: number) => number, d0: number, d1: number): { z: (x: number) => number; x: (d: number) => number } {
  const dz = junctionShift(R);
  const n = Math.max(2, Math.ceil((d1 - d0) / 0.05));
  const pts = Array.from({ length: n + 1 }, (_, i) => {
    const d = d0 + ((d1 - d0) * i) / n;
    const q = loopPoint(d, off(d));
    return [q.x, q.z - dz];
  });
  const z = (x: number) => {
    let [lo, hi] = [0, n];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid][0] < x) lo = mid;
      else hi = mid;
    }
    const [[x0, z0], [x1, z1]] = [pts[lo], pts[hi]];
    return z0 + ((z1 - z0) * THREE.MathUtils.clamp((x - x0) / (x1 - x0 || 1), 0, 1));
  };
  return { z, x: (d) => loopPoint(d, off(d)).x };
}
/** How far (x, z) is from that track, near the toe. */
const ringGap = (r: number, x: number, z: number) => (x > 0 && STRAIGHT_STATIONS ? Math.abs(z + r) : Math.abs(Math.hypot(x, z) - r));

/**
 * Sleepers for the loop (square to it), the lead-in and the junction, for the train's track
 * (corner radius R, lead-in along z = −R, in the junction's frame) and, with two tracks, the
 * outer one (radius R2, along z = −R2) with the slip between the train's lead-in and the outer
 * ring. Along the lead-in and through the junction they're square to the straight, and tracks
 * that come within a sleeper's length of each other share one long timber.
 */
/** A sleeper's width along the track, and the least gap between two (closer, they're merged). */
const SLEEPER_W = 0.451;
const SLEEPER_GAP = 0.205;

export function buildSleepers(R: number, leadStart: number, outer: { R2: number; links: Link[]; scissors?: { length: number; radius: number } | null } | null): { mesh: THREE.InstancedMesh; yawAt: (x: number, z: number) => number; nearest: SleeperAt } {
  const L = consist.sleeperLen;
  const links = outer?.links ?? [];
  const dummy = new THREE.Object3D();
  const matrices: THREE.Matrix4[] = [];
  const laid: [number, number, number][] = [];
  const add = (x: number, z: number, yaw: number, len: number) => {
    dummy.position.set(x, SLEEPER.top - SLEEPER.h / 2, z);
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
  // (the circle's double crossover, `scissors` long round from the points, lies on radial timbers
  // instead: see below)
  const radialScissors = !STRAIGHT_STATIONS && outer?.scissors ? outer.scissors.length : 0;
  const onward = radialScissors ? undefined : links.find((l) => l.ends[0] === 'ring1');
  let ringTo = JUNCTION_END;
  if (onward) while (ringTo < R && onward.z(ringTo) - ringZ(R, ringTo) > -L - SLEEPER_GAP) ringTo += 0.05;
  const rings = [{ r: R, from: junctionStart(R), to: lastSquare(ringTo) }, ...(outer ? [{ r: outer.R2, from: sharedTimbersFrom(outer.R2, R), to: xLast }] : [])];
  // A link within a sleeper's length (and a gap) of a ring and of another track (a lead-in, or the
  // other ring) shares their timbers: the rings there are on the square ones too (else each would
  // stretch its own radial ones to it, across the others)
  const reach = L + SLEEPER_GAP;
  for (const l of radialScissors ? [] : links) {
    for (let x = firstSquare(l.from); x < l.to; x += SLEEPER_PITCH) {
      const z = l.z(x);
      const near = rings.filter(({ r }) => ringGap(r, x, z) < reach);
      const nearLead = x < xLast + 1e-6 && [R, outer?.R2 ?? NaN].some((r) => Math.abs(z + r) < reach);
      if (near.length > 1 || (near.length && nearLead)) for (const ring of near) [ring.from, ring.to] = [Math.min(ring.from, x), Math.max(ring.to, x)];
    }
  }
  // (straight stations: the double crossover's diagonals run between the tracks all the way, so
  // both are on square timbers to its far end)
  if (STRAIGHT_STATIONS) for (const l of links) for (const ring of rings) ring.to = Math.max(ring.to, lastSquare(l.to));
  /** Whether a link at (x, z) is on a ring's own (radial) sleepers there, outside its square ones. */
  const onRingSleepers = (x: number, z: number) => rings.some(({ r, from, to }) => (x < firstSquare(from) - 1e-6 || x > to + 1e-6) && ringGap(r, x, z) < L + SLEEPER_GAP);

  // Lead-in and junction: at each sleeper, the tracks' centres, merged where their sleepers would touch
  for (let x = lastSquare(radialScissors ? JUNCTION_END : Math.max(JUNCTION_END, ...links.map((l) => l.to))); x > leadStart + 0.205; x -= SLEEPER_PITCH) {
    const zs = x < xLast + 1e-6 ? [-R, ...(outer ? [-outer.R2] : [])] : [];
    for (const l of links) if (x > l.from && x < l.to && !onRingSleepers(x, l.z(x)) && !(radialScissors && x > xLast + 1e-6)) zs.push(l.z(x));
    for (const { r, from, to } of rings) if (x > from - 1e-6 && x < to + 1e-6) zs.push(ringZ(r, x)); // (x is stepped there: allow for rounding)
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

  // Round the loop: square to it, except where the junction's square ones take over
  const dz = junctionShift(R);
  // (the circle's double crossover: rows of timbers square to the loop, from the junction's square
  // ones to a pitch past its far end, each ring's own on from there. Along each, a sleeper's worth
  // under each track and each diagonal, merged where they'd touch, as the junction's are: by its
  // ends each track's own, lengthened under the diagonal beside it; between, long ones across both)
  const sharedTo = radialScissors + SLEEPER_PITCH;
  if (radialScissors && outer?.scissors) {
    const s = outer.R2 - R;
    const { length, radius } = outer.scissors;
    const d0 = R * Math.asin(xLast / R);
    const n = Math.round((sharedTo - d0) / SLEEPER_PITCH);
    for (let i = 1; i <= n; i++) {
      const d = d0 + ((sharedTo - d0) * i) / n;
      const off = scissorsOffset(s, length, radius, d);
      const os = [0, s, ...(d < length ? [off, s - off] : [])].sort((a, b) => a - b);
      const yaw = mod(-loopPoint(d).psi + Math.PI, TAU) - Math.PI;
      const lay = (lo: number, hi: number) => {
        const q = loopPoint(d, (lo + hi) / 2);
        add(q.x, q.z - dz, yaw, hi - lo);
      };
      let [lo, hi] = [os[0] - L / 2, os[0] + L / 2];
      for (const o of os.slice(1)) {
        if (o - L / 2 - hi < SLEEPER_GAP) hi = Math.max(hi, o + L / 2);
        else {
          lay(lo, hi);
          [lo, hi] = [o - L / 2, o + L / 2];
        }
      }
      lay(lo, hi);
    }
  }
  for (const { r, from, to } of rings) {
    // (along this track, o out from the train's, from the toe round to it again)
    const o = r - R;
    const C = loopTrackLength(0, loopLength(), o);
    const count = Math.round(C / SLEEPER_PITCH);
    const step = C / count;
    /** How far along the track from the toe at x near it (behind it, round to it from the far end). */
    const along = (x: number) => mod(x > 0 && STRAIGHT_STATIONS ? x : r * Math.asin(x / r), C);
    /** A sleeper's turn from square to the lead-in's line, square to the track t along it. */
    const turn = (t: number) => mod(-loopPoint(loopDAt(t, o)).psi + Math.PI, TAU) - Math.PI;
    const place = (t: number, yaw: number) => {
      const q = loopPoint(loopDAt(t, o), o);
      addRing(q.x, q.z - dz, yaw);
    };
    // (past the toe: from a pitch past the junction's square timbers, or past the double crossover's
    // radial ones, level with where they end on this track)
    const tR = radialScissors ? loopTrackLength(0, sharedTo, o) + step : along(STRAIGHT_STATIONS ? to + SLEEPER_PITCH : Math.min(to + SLEEPER_PITCH, r));
    const tL = along(firstSquare(from) - SLEEPER_PITCH);
    // The loop's evenly spaced sleepers don't line up with the junction's: the last few each side
    // are spread evenly up to a pitch from its square ones, turning to square, so the spacing
    // stays about a pitch along both rails (each turned at most 5° from the last). (After the
    // double crossover's radial timbers, square to the loop already: only spread out.)
    const span = (t: number) => step * Math.max(3, Math.ceil(Math.abs(turn(t)) / THREE.MathUtils.degToRad(5)));
    const [nearL, nearR] = [span(tL), radialScissors ? 3 * step : span(tR)];
    const ts: number[] = [];
    for (let i = 0; i < count; i++) {
      const t = i * step;
      if (t > tL - nearL || t < tR + nearR) continue;
      ts.push(t);
    }
    for (const t of ts) place(t, turn(t));
    for (const [from, to, square] of [[tL - nearL, tL, true], [tR + nearR, tR, !radialScissors]] as const) {
      const anchor = ts.reduce((p, t) => (Math.abs(t - from) < Math.abs(p - from) ? t : p));
      const n = Math.max(1, Math.round(Math.abs(to - anchor) / step));
      for (let k = 1; k <= n; k++) {
        const t = anchor + ((to - anchor) * k) / n;
        place(t, square ? (1 - k / (n + 1)) * turn(t) : turn(t)); // (the one by the square ones already turned a step)
      }
    }
  }

  const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(SLEEPER_W, SLEEPER.h, 1), mat(0x6b4a2f), matrices.length);
  matrices.forEach((m, i) => sleepers.setMatrixAt(i, m));
  sleepers.castShadow = true;
  sleepers.receiveShadow = true;
  sleepers.position.z = dz;
  sleepers.computeBoundingSphere();
  const yawAt = (x: number, z: number) => laid.reduce((p, s) => (Math.hypot(s[0] - x, s[1] - z) < Math.hypot(p[0] - x, p[1] - z) ? s : p))[2];
  /** The sleeper nearest (x, z) (in the world, not the junction's frame): its middle and the way it lies across the track. */
  const nearest: SleeperAt = (x, z) => {
    const s = laid.reduce((p, q) => (Math.hypot(q[0] - x, q[1] + dz - z) < Math.hypot(p[0] - x, p[1] + dz - z) ? q : p));
    return [s[0], s[1] + dz, Math.sin(s[2]), Math.cos(s[2])];
  };
  return { mesh: sleepers, yawAt, nearest };
}
/** The sleeper nearest a point: its middle (x, z) and its length's direction (ux, uz). */
export type SleeperAt = (x: number, z: number) => [number, number, number, number];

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
  let [lo, hi] = [0, most];
  if (!clear(hi)) return most;
  for (let i = 0; i < 30; i++) [lo, hi] = clear((lo + hi) / 2) ? [lo, (lo + hi) / 2] : [(lo + hi) / 2, hi];
  return Math.min(most, hi + spare);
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

/** (?debug=red-rail) The red flange space along the route of rail r and its partner, from x0 to x1 (see buildRedRails). */
function redRoute(r: JunctionRail, x0: number, x1: number, p0 = x0, p1 = x1, joins: [{ x: number; z: (x: number) => number }, { x: number; z: (x: number) => number }] | null = null): THREE.Mesh {
  // (the rail from x0 to x1, its partner from p0 to p1; each ending square to the rail it runs on onto, if given)
  const strip = (q: JunctionRail, a: number, b: number, join?: { x: number; z: (x: number) => number }) => redStrip(q.z, a, b, q.flange * (RAIL_W / 2 + FLANGEWAY / 2), join);
  const parts = [strip(r, x0, x1, joins?.[0]), strip(r.partner!, p0, p1, joins?.[1])];
  const m = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshBasicMaterial({ color: 0xff0000 }));
  parts.forEach((p) => p.dispose());
  return m;
}

/**
 * (?debug=red-rail) A red bar along the line z(x) set off by o along its normal, from x0 to x1: one
 * strip, each section square to the line, so it neither cracks round a curve nor ends askew.
 */
function redStrip(z: (x: number) => number, x0: number, x1: number, o: number, join?: { x: number; z: (x: number) => number }): THREE.BufferGeometry {
  const n = Math.max(1, Math.ceil((x1 - x0) / 0.25));
  const pos: number[] = [];
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    // (at the end where it runs on onto another rail, `join`: its section square to that rail, as
    // that rail's own red starts there, so the two meet without a step)
    const zz = join && Math.abs(x - join.x) < 1e-9 ? join.z : z;
    const k = (zz(x + 1e-4) - zz(x - 1e-4)) / 2e-4;
    const l = Math.hypot(1, k);
    const [nx, nz] = [-k / l, 1 / l];
    for (const side of [-1, 1]) {
      const w = o + (side * FLANGEWAY) / 2;
      for (const y of [RED_BOTTOM, RED_BOTTOM + RED_H]) pos.push(x + nx * w, y, zz(x) + nz * w);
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
export function buildJunction(R: number, leadStart: number, outer: { R2: number; crossover: { from: number; to: number } | null; slip: Slip | null; slip2: Slip | null; scissors: { length: number; radius: number } | null } | null, yawAt: (x: number, z: number) => number = () => 0): THREE.Group {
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
  /** A loop track of radius r near the toe. */
  const ring = (r: number) => (x: number) => ringZ(r, x);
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
  // (straight stations: the double crossover on the straight ahead of the toes, the tracks on past it)
  const sc = outer?.scissors?.length ?? 0;
  const Rd = outer?.scissors?.radius ?? R;
  const bx = scissorsBladeLength(Rd);
  /** (the double crossover) x level with d round the loop, on a rail o out from the train's track. */
  const ringX = (d: number, o: number) => loopPoint(d, o).x;
  const xEnd1 = mirror ? Math.max(xEnd, -crossingX(R) + margin) : sc ? ringX(sc, consist.halfGauge) + xEnd : xEnd;
  const xEnd2 = mirror ? mirror.ring[1] + xEnd : sc ? ringX(sc, R2 - R + consist.halfGauge) + xEnd : xEnd;
  /**
   * The scissors' blades on a ring's rail o out from the train's track, facing the other track: at
   * its toes, and where the diagonals join. Each bx along x from its toe, as buildSwitch lays the
   * blade (not bx round the curve, which reaches less far along x: the fixed rail would start short of
   * the blade's heel, and its end show beside it).
   */
  const scBlades = (o: number): [number, number][] => (sc ? [[0, bx], [ringX(sc, o) - bx, ringX(sc, o)]] : []);
  const Rc = CROSSOVER_RADIUS;
  const bc = bladeLength(Rc);

  /** The tracks' centre lines' z at x, near the junction. */
  const centres = (x: number) => [
    -R,
    ...(outer ? [-R2] : []),
    ...[R, R2].filter((r) => Math.abs(x) < r).map((r) => ringZ(r, x)),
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
  /** The links' rail pairs, the x between their switches' blades (for the red rails), and where the second rail's red ends if not level with the first's (round a curve their blades are apart). */
  const linkReds: [JunctionRail, JunctionRail, number, number, number?][] = [];
  const b1 = bladeLength(R);
  // (with the mirror, the lead-in's rails carry on past the toe as its rails: straight, then curving)
  const lead = (o: number) => (mirror ? (x: number) => (x < mirror.to ? -R + o : circle(mirror.centre, slip2!.centre[1], slip2!.radius - o, true)(x)) : line(-R + o));
  const A1 = add(lead(hg), xw, mirror ? mirror.ring[0] : 0, -1, [[-b1, 0], ...(slip2 ? [[slip2.to - slip2.blades[1], slip2.to], [0, b1]] as [number, number][] : [])]);
  const link = crossover ?? slip;
  const S1 = add(lead(-hg), xw, mirror ? mirror.ring[1] : 0, 1, [...(link ? [[link.from, link.from + (slip ? bs : bc)]] as [number, number][] : []), ...(mirror ? [[mirror.ring[1] - slip2!.blades[0], mirror.ring[1]]] as [number, number][] : [])]);
  const O1 = add(ring(R + hg), xr1, xEnd1, 1, [[-b1, 0], ...(mirror ? [[0, b1]] as [number, number][] : []), ...scBlades(hg)]);
  const I1 = add(ring(R - hg), xr1, xEnd1, -1);
  pair(A1, S1);
  pair(O1, I1);
  const switches: (ReturnType<typeof buildSwitch> & { rest: () => number; slip?: boolean; mirror?: boolean; xo?: boolean; id: SwitchId })[] = [{ ...buildSwitch(A1, O1, 0, -1, TRACKS === 2 ? 1 : -1, b1, railMat), rest: mainRest(1), id: 'main' }];
  const plain: { z: number }[] = [{ z: -R + hg }, { z: -R - hg }];
  const rings = [R + hg, R - hg].map((r) => ({ r, from: xr1, to: xEnd1 }));
  if (outer) {
    const b2 = bladeLength(R2);
    const A2 = add(line(-R2 + hg), xw, 0, -1, [[-b2, 0], ...(crossover ? [[crossover.to - bc, crossover.to] as [number, number]] : [])]);
    const S2 = add(line(-R2 - hg), xw, 0, 1);
    const O2 = add(ring(R2 + hg), xr2, xEnd2, 1, [[-b2, 0], ...(slip ? [[onRingOf(slip.to)[1] - bsFar, onRingOf(slip.to)[1]] as [number, number]] : [])]);
    const I2 = add(ring(R2 - hg), xr2, xEnd2, -1, slip2 ? [[onRingOf(slip2.from)[0], onRingOf(slip2.from)[0] + slip2.blades[0]], [mirror!.ring[0] - slip2.blades[0], mirror!.ring[0]]] : scBlades(R2 - R - hg));
    pair(A2, S2);
    pair(O2, I2);
    switches.push({ ...buildSwitch(A2, O2, 0, -1, -1, b2, railMat), rest: mainRest(2), id: 'main2' });
    plain.push({ z: -R2 + hg }, { z: -R2 - hg });
    rings.push(...[R2 + hg, R2 - hg].map((r) => ({ r, from: xr2, to: xEnd2 })));
    if (sc) {
      // The double crossover: a diagonal off each track at the toes (d = 0), outwards from the
      // train's and inwards from the outer one, onto the other sc along; laid round the loop, each two
      // curves of radius Rd reversing halfway (see scissorsOffset), the second the first's mirror image
      // across the middle between the tracks (so its rails swap sides). Each diagonal's switches are
      // thrown together
      const s = R2 - R;
      const off = (d: number) => scissorsOffset(s, sc, Rd, d);
      /** A diagonal's rail o out from its centre line (off its train's track if not mirrored, else the outer one's). */
      const diagonal = (o: number, mirrored: boolean) => {
        const l = loopLine(R, (d) => (mirrored ? s - off(d) : off(d)) + o, 0, sc);
        return { z: l.z, x0: l.x(0), x1: l.x(sc), at: l.x };
      };
      const [ap, am, bm, bp] = [diagonal(-hg, false), diagonal(hg, false), diagonal(hg, true), diagonal(-hg, true)];
      // (each blade bx along x from its toe, as on the rings: see scBlades)
      const Ap = add(ap.z, ap.x0, ap.x1, -1, [[ap.x0, ap.x0 + bx]]);
      const Am = add(am.z, am.x0, am.x1, 1, [[am.x1 - bx, am.x1]]);
      const Bm = add(bm.z, bm.x0, bm.x1, 1, [[bm.x0, bm.x0 + bx]]);
      const Bp = add(bp.z, bp.x0, bp.x1, -1, [[bp.x1 - bx, bp.x1]]);
      // (each fixed end, where its rail runs on onto a ring's at a slight angle, cut along that
      // ring's rail: each cut square to its own line, the two would leave a sliver of a notch)
      Ap.joins = [null, I2];
      Am.joins = [O1, null];
      Bm.joins = [null, O1];
      Bp.joins = [I2, null];
      pair(Ap, Am);
      pair(Bm, Bp);
      // (each diagonal's red between its two switches' blades: bx along x from each toe, see below)
      linkReds.push([Ap, Am, bx, ap.x1 - bx, am.x1 - bx], [Bm, Bp, bx, bm.x1 - bx, bp.x1 - bx]);
      // (the far ones turned with the track there, as its timbers are)
      switches.push({ ...switchAt(O1, Ap, 0, 1, bx, 1), rest: () => 0, mirror: true, id: 'mirror' });
      switches.push({ ...switchAt(I2, Am, ringX(sc, s - hg), -1, bx, -1, am.x1), rest: () => 0, mirror: true, id: 'mirrorRing' });
      switches.push({ ...switchAt(I2, Bm, 0, 1, bx, -1), rest: () => 0, xo: true, id: 'xoLead2' });
      switches.push({ ...switchAt(O1, Bp, ringX(sc, hg), -1, bx, 1, bp.x1), rest: () => 0, xo: true, id: 'xoLead' });
    }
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
      const [toP, toM] = onRingOf(to);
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
      const [frP, frM] = onRingOf(from);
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
    const parts = linkReds.flatMap(([a, b, x0, x1, bx1 = x1]) => ([[a, x1], [b, bx1]] as const).map(([r, e]) => redStrip(r.z, x0, e, r.flange * (RAIL_W / 2 + FLANGEWAY / 2))));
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
  const xoGang = layoutSwitches.filter((_, i) => switches[i].xo);
  if (xoGang.length > 1) for (const sw of xoGang) sw.gang = xoGang;
  const grass = grassTrack();
  const laid = layJunction(rails, switches.flatMap((s) => s.sweep), grass);
  g.add(mesh(laid.rails, railMat), mesh(laid.guards, guardRailMat()), mesh(laid.plates, railMat));
  if (laid.grooves) g.add(...grooveMeshes(laid.grooves));
  // Elsewhere: the lead-ins up to the junction, and the rings round from it (grass track: each with a
  // guard rail beside it, on its flange side, as the junction's: see GUARD_OFF)
  const guardMat = guardRailMat();
  const [gy0, gy1] = [RAIL_TOP - GUARD_DEPTH, RAIL_Y - RAIL_H / 2 + GUARD_H];
  /** Towards a rail's track's middle (±1 across): the side its flanges and its guard are on. */
  const inward = (rail: number, centres: number[]) => Math.sign(centres.reduce((c, q) => (Math.abs(q - rail) < Math.abs(c - rail) ? q : c)) - rail);
  if (xw > leadStart)
    for (const { z } of plain) {
      g.add(box(xw - leadStart, RAIL_H, RAIL_W, railMat, (leadStart + xw) / 2, RAIL_Y, z));
      if (grass) {
        const side = inward(z, [-R, ...(outer ? [-outer.R2] : [])]);
        g.add(box(xw - leadStart, gy1 - gy0, GUARD_W, guardMat, (leadStart + xw) / 2, (gy0 + gy1) / 2, z + side * GUARD_OFF));
        g.add(...grooveMeshes(new THREE.BoxGeometry(xw - leadStart, GROOVE_Y - GROOVE_FLOOR, FLANGEWAY).translate((leadStart + xw) / 2, (GROOVE_Y + GROOVE_FLOOR) / 2, z + side * (RAIL_W / 2 + FLANGEWAY / 2))));
      }
    }
  // (round the loop: from where the junction's rails end past the toe, to where they start behind it)
  const dz = junctionShift(R);
  for (const { r, from, to } of rings) {
    // (each end run JOIN_OVERLAP into the junction's rail: its ends, cut from polygons rounded to
    // 0.1 mm, don't quite meet these exact ones, and the crack shows the dark end faces)
    const [d0, d1] = [(to > 0 && STRAIGHT_STATIONS ? to : R * Math.asin(to / r)) - JOIN_OVERLAP, loopLength() + R * Math.asin(from / r) + JOIN_OVERLAP];
    // (no end faces: inside the junction's rails, their top edges would flicker through its top)
    for (const geo of loopSlabGeometry(d0, d1, r - R - RAIL_W / 2, r - R + RAIL_W / 2, RAIL_H, RAIL_Y - RAIL_H / 2, false)) g.add(mesh(geo.translate(0, 0, -dz), railMat));
    if (grass) {
      const side = inward(r, [R, ...(outer ? [outer.R2] : [])]);
      const o = r - R + side * GUARD_OFF;
      for (const geo of loopSlabGeometry(d0, d1, o - GUARD_W / 2, o + GUARD_W / 2, gy1 - gy0, gy0, false)) g.add(mesh(geo.translate(0, 0, -dz), guardMat));
      // (and the groove between, over the grass: see GROOVE_Y)
      const og = r - R + side * (RAIL_W / 2 + FLANGEWAY / 2);
      for (const geo of loopSlabGeometry(d0, d1, og - FLANGEWAY / 2, og + FLANGEWAY / 2, GROOVE_Y - GROOVE_FLOOR, GROOVE_FLOOR)) g.add(...grooveMeshes(geo.translate(0, 0, -dz)));
    }
  }
  g.position.z = dz;
  g.traverse((c) => {
    c.castShadow = true;
    c.receiveShadow = true;
  });
  return g;
}

/** z of the crossover's centre line at x (from ≤ x ≤ to): leaving the track at z = −R on one curve, reversing halfway onto another into the track s further out. */
export function crossoverZ(R: number, s: number, from: number, to: number, x: number, Rc = CROSSOVER_RADIUS): number {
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
  /**
   * (round a curve) The far end's blades on each of that track's rails (its inner, then its outer):
   * level with the toe they're apart along x, so each rail's red breaks for its own.
   */
  farRails?: [[number, number], [number, number]];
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
   * Both red rails round the loop track whose lead-in is along z = −r, from x = x0 forwards (round
   * the loop) to x = x1, both near the points: each ending level with its rail's point at that x
   * (a blade's section, set off from the rail along its normal, takes over there: on a curve that
   * keeps the angle). Near the points the loop is its corner behind them, and the corner or (straight
   * stations) a straight ahead.
   */
  const rc = loopShape().corner;
  /** (only the inner rail, side 0, or the outer, side 1, if given) */
  const ring = (r: number, x0: number, x1: number, side?: 0 | 1) =>
    new THREE.Mesh(
      mergeGeometries((side === undefined ? [-d, d] : [side ? d : -d]).flatMap((o) => {
        const rr = rc + r - R + Math.sign(o) * consist.halfGauge;
        const at = (x: number) => mod(x > 0 && STRAIGHT_STATIONS ? x : rc * Math.asin(x / rr), loopLength());
        // (run on a little into the next red at each end, so no crack shows between them: see JOIN_OVERLAP)
        const d0 = at(x0);
        return loopSlabGeometry(d0 - JOIN_OVERLAP, at(x1) + (at(x1) <= d0 ? loopLength() : 0) + JOIN_OVERLAP, r - R + o - W / 2, r - R + o + W / 2, H, bottom);
      }))!,
      material,
    );
  // Each track: its ring and lead-in, and round the tunnel's curve; up to the blades of its
  // points, and of the links' where they join it (between a toe and its heel)
  const links = outer?.links ?? [];
  /** The links' blades on a track, as x spans in order along it (round a ring from its points: x > 0 first). */
  const order = ([u]: number[]) => (u < 0 ? TAU * R : 0) + u;
  const gaps = (track: LinkEnd, side?: 0 | 1) => links.flatMap((l) => l.ends.flatMap((e, i) => (e !== track ? [] : [i === 1 && side !== undefined && l.farRails ? l.farRails[side] : l.spans[i]]))).sort((u, v) => order(u) - order(v));
  /** The pieces from x0 to x1 between the gaps, each added as piece(from, to). */
  const between = (spans: number[][], x0: number, x1: number, piece: (a: number, b: number) => THREE.Object3D) => {
    let at = x0;
    for (const [u, v] of spans) {
      // (none where a gap starts right where the last ended: round a ring that would be all the way round)
      if (u - at > 1e-6) g.add(piece(at, u));
      at = v;
    }
    g.add(piece(at, x1));
  };
  // (round the ring from the points, broken at every link's blades on it: each rail at its own)
  for (const side of [0, 1] as const) between(gaps('ring1', side), 0, -bladeLength(R), (a, b) => ring(R, a, b, side));
  between(gaps('lead1'), leadStart, -bladeLength(R), (a, b) => line(-R, a, b));
  g.add(arc(leadStart, 0, R, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2));
  if (outer) {
    const { R2 } = outer;
    // (round the ring from the points, so the gaps short of it come in order along it)
    for (const side of [0, 1] as const) between(gaps('ring2', side), 0, -bladeLength(R2), (a, b) => ring(R2, a, b, side));
    between(gaps('lead2'), leadStart, -bladeLength(R2), (a, b) => line(-R2, a, b));
    g.add(arc(leadStart, 0, R2, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2));
  }
  return g;
}

/** The run track's main points are set for the lead-in until the whole train has passed the toe; the other's rest set for the ring. */
const pointsTarget = () => (state.offRoute || state.s - consist.tail > 0.615 ? 1 : 0);
const mainRest = (track: 1 | 2) => () => (runTrack() === track ? pointsTarget() : 1);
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
  const grass = grassTrack();
  if (bed) {
    // World angles −π/2 − TUNNEL_BEND..−π/2 about (x0, 0); RingGeometry's θ maps to world −θ once laid flat.
    // (grass track: a road surface instead, just under the rails' tops)
    const ballastGeo = new THREE.RingGeometry(bed[0], bed[1], Math.ceil((TUNNEL_BEND * bed[1]) / 0.513), 4, Math.PI / 2, TUNNEL_BEND) // (fine enough for the fade)
      .rotateX(-Math.PI / 2)
      .translate(x0, grass ? ROAD_Y : LEAD_BED_TOP, 0);
    const ballast = new THREE.Mesh(
      darkenInTunnel(ballastGeo, x0, R),
      tunnelFog(mat(grass ? 0xd8d2c4 : 0x9a8f80, { roughness: 1, vertexColors: true })),
    );
    ballast.visible = grass || !DEBUG.has('no-ballast');
    g.add(ballast);
  }

  const count = Math.floor((TUNNEL_BEND * R) / SLEEPER_PITCH);
  const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(SLEEPER_W, SLEEPER.h, consist.sleeperLen), tunnelFog(mat(0x6b4a2f)), count);
  const dummy = new THREE.Object3D();
  const shade = new THREE.Color();
  for (let k = 0; k < count; k++) {
    const phi = -Math.PI / 2 - ((k + 0.5) * SLEEPER_PITCH) / R;
    const x = x0 + R * Math.cos(phi);
    const z = R * Math.sin(phi);
    dummy.position.set(x, SLEEPER.top - SLEEPER.h / 2, z);
    dummy.rotation.set(0, tangentYaw(phi), 0);
    dummy.updateMatrix();
    sleepers.setMatrixAt(k, dummy.matrix);
    const l = tunnelLight(x, z, x0, R);
    sleepers.setColorAt(k, shade.setRGB(l, l, l));
  }
  if (!grass) g.add(sleepers);

  // The same steel as outside (unlit grey would show the dark rail sides light), faded with depth
  const railMat = tunnelFog(polishedTops(plainRailMat()));
  railMat.vertexColors = true;
  for (const [r, inward] of [[R - consist.halfGauge, 1], [R + consist.halfGauge, -1]] as const) {
    const rail = railArc(r, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2).translate(x0, 0, 0);
    g.add(mesh(darkenInTunnel(rail, x0, R), railMat));
    // (grass track: its guard rail too, on its flange side)
    if (grass) {
      const [y0, y1] = [RAIL_TOP - GUARD_DEPTH, RAIL_Y - RAIL_H / 2 + GUARD_H];
      const rg = r + inward * GUARD_OFF;
      const guard = arcSlabGeometry(rg - GUARD_W / 2, rg + GUARD_W / 2, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2, y1 - y0, y0).translate(x0, 0, 0);
      const guardMat = tunnelFog(guardRailMat());
      guardMat.vertexColors = true;
      g.add(mesh(darkenInTunnel(guard, x0, R), guardMat));
      // (its groove: on the road surface in here, see buildTunnelTrack's bed)
      const rf = r + inward * (RAIL_W / 2 + FLANGEWAY / 2);
      const top = ROAD_Y + 0.0005;
      g.add(...grooveMeshes(arcSlabGeometry(rf - FLANGEWAY / 2, rf + FLANGEWAY / 2, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2, top - GROOVE_FLOOR, GROOVE_FLOOR).translate(x0, 0, 0)));
    }
  }
  // The fade alone darkens them: the hill's shadow would fall across in a hard edge
  g.traverse((o) => (o.receiveShadow = false));
  return g;
}

/** A track's centre line, for keeping a third rail clear of it: a loop track (o out from the train's), a lead-in along z (x ≤ 0), or a polyline. */
export type CentreLine = { loop: number } | { lead: number } | { pts: [number, number][] };

/** Distance from (x, z) to a centre line. */
function distanceTo(line: CentreLine, x: number, z: number): number {
  if ('loop' in line) return Math.abs(loopNearest(x, z).o - line.loop);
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
export function buildThirdRail(R: number, x0: number, ringSide: 1 | -1, leadSide: 1 | -1, others: CentreLine[], homeX: number, contact: 'under' | 'top' = 'under', sleeper: SleeperAt | null = null): THREE.Group {
  const g = new THREE.Group();
  // Contact underneath (Munich, Berlin): under a cover, held from above on brackets; on top (London's
  // positive rail): bare, on insulators
  const covered = contact === 'under';
  const T = covered ? THIRD_RAIL : { ...POSITIVE_RAIL, bottom: POSITIVE_RAIL.top - POSITIVE_RAIL.h };
  const steel = covered ? mat(0x8a9097, { metalness: 0.6, roughness: 0.45 }) : polishedTops(plainRailMat());
  const coverMat = mat(0xb9b4a4, { roughness: 0.7 });
  const bracketMat = covered ? mat(0x4a4e52, { roughness: 0.7 }) : mat(0x6e5a48, { roughness: 0.6 });
  const top = T.bottom + T.h;
  const coverY = top + 0.03;
  const posts: THREE.Matrix4[] = [];
  const arms: THREE.Matrix4[] = [];
  /** (bare) Its lengths, and the insulators under them. */
  const bare: THREE.BufferGeometry[] = [];
  const insulators: THREE.Matrix4[] = [];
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
      ...(covered ? [[arcSlabGeometry(Math.min(r - s * 0.06, r + s * 0.2), Math.max(r - s * 0.06, r + s * 0.2), a0, a1, 0.025, coverY), coverMat] as const] : []),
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
  // (bare, London's: only clear of the other tracks' running rails and their flangeways, so through
  // points it carries on along the side away from the other route)
  const room = covered ? T.off + 0.5 : consist.halfGauge + RAIL_W / 2 + FLANGEWAY + T.w / 2 + 0.1;
  const clear = (x: number, z: number, own: (l: CentreLine) => boolean) => others.every((l) => own(l) || distanceTo(l, x, z) > room);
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
  // Round the loop (this track o out from the train's), and along the lead-in from the tunnel's
  // curve to the junction (straight)
  const o = R - state.radius;
  const ownRing = (l: CentreLine) => 'loop' in l && Math.abs(l.loop - o) < 1e-6;
  const ringClear = (s: number) => (d: number) => {
    const q = loopPoint(d, o + s * T.off);
    return clear(q.x, q.z, ownRing);
  };
  const ownLead = (l: CentreLine) => 'lead' in l && l.lead === -R;
  const leadClear = (s: number) => (x: number) => clear(x, -R + s * T.off, ownLead);
  const atStation = (d: number) =>
    stations.some((st) => {
      // (a station's length along this track: less along the train's, round a curve further out)
      const r = loopRadius(st.d);
      return Math.abs(mod(d - st.d + loopLength() / 2, loopLength()) - loopLength() / 2) < station / (1 + (r ? o / r : 0));
    });
  // Each side's rail where it's clear; where the usual side's isn't, the other side's, if that is and
  // no platform is beside the track there. (Bare, London's: the other side's starts and ends far
  // enough beyond the usual side's for each to be at full height where the other slopes, so a shoe
  // always has one.)
  const swap = covered ? 0 : (2 * (POSITIVE_RAIL.top - RAIL_TOP + 0.03)) / RAMP_SLOPE + 0.5;
  const blockedNear = (clearAt: (t: number) => boolean) => (t: number) => !clearAt(t) || [-1, -0.5, 0.5, 1].some((k) => swap > 0 && !clearAt(t + k * swap));
  const ringOk = (s: number) => (s === ringSide ? ringClear(s) : (d: number) => blockedNear(ringClear(ringSide))(d) && ringClear(s)(d) && !atStation(d));
  const leadOk = (s: number) => (s === leadSide ? leadClear(s) : (x: number) => blockedNear(leadClear(leadSide))(x) && leadClear(s)(x) && Math.abs(x - homeX) > station);
  /**
   * (bare, London's) Each side's lengths along a track from t0 to t1 (sampled every step): the usual
   * side's where it's clear; but near anywhere it isn't (within BRANCH: a junction), the other
   * side's, so through points the rail keeps to the side of each branch away from the other, as it
   * came from the shared track; back on the usual side once that's clear for BRANCH, the two
   * overlapping by `swap` where it changes.
   */
  const BRANCH = 15;
  const bareRuns = (t0: number, t1: number, step: number, usualClear: (t: number) => boolean, otherClear: (t: number) => boolean) => {
    const n = Math.max(1, Math.ceil((t1 - t0) / step));
    const ts = Array.from({ length: n + 1 }, (_, i) => t0 + ((t1 - t0) * i) / n);
    const blocked = ts.map((t) => (usualClear(t) ? 0 : 1));
    const sums = [0];
    for (const b of blocked) sums.push(sums.at(-1)! + b);
    const blockedWithin = (i: number, reach: number) => {
      const k = Math.round(reach / step);
      return sums[Math.min(n + 1, i + k + 1)] - sums[Math.max(0, i - k)] > 0;
    };
    const asRuns = (on: boolean[]) => {
      const out: [number, number][] = [];
      let start: number | null = null;
      on.forEach((v, i) => {
        if (v) start ??= ts[i];
        if ((!v || i === n) && start !== null) {
          out.push([start, v ? ts[i] : ts[i - 1]]);
          start = null;
        }
      });
      return out.filter(([a, b]) => b > a);
    };
    return {
      usual: asRuns(ts.map((_, i) => !blocked[i] && !blockedWithin(i, BRANCH - swap))),
      other: asRuns(ts.map((t, i) => blockedWithin(i, BRANCH) && otherClear(t))),
    };
  };
  const ringBare = covered ? null : bareRuns(0, loopLength(), 0.25, ringClear(ringSide), (d) => ringClear(-ringSide)(d) && !atStation(d));
  const leadBare = covered ? null : bareRuns(x0, 0, 0.25, leadClear(leadSide), (x) => leadClear(-leadSide)(x) && Math.abs(x - homeX) > station);
  /** (bare) A side's lengths: the usual or the other. */
  const bareOf = (b: NonNullable<typeof ringBare>, s: number, usual: number) => (s === usual ? b.usual : b.other);
  // (at the toe the lead-in runs straight on into the loop: its −z side is the loop's outside, so a
  // bare rail carrying on across it there stays level)
  const reaches = (rs: [number, number][], t: number) => rs.some(([a, b]) => a - 0.3 <= t && t <= b + 0.3);
  const acrossToe = {
    ring: (s: number) => (leadBare ? reaches(bareOf(leadBare, -s, leadSide), 0) : leadOk(-s)(-0.05)),
    lead: (s: number) => (ringBare ? reaches(bareOf(ringBare, -s, ringSide), 0) : ringOk(-s)(0.05)),
  };
  for (const s of [ringSide, -ringSide]) {
    const ro = o + s * T.off;
    const step = (0.25 * loopShape().corner) / (loopShape().corner + ro); // (a quarter metre along the rail round a corner)
    for (const [d0, d1] of ringBare ? bareOf(ringBare, s, ringSide) : runs(0, loopLength(), step, ringOk(s))) {
      const len = loopTrackLength(d0, d1, ro);
      if (len < MIN_RUN) continue;
      if (!covered) {
        // (bare, its ends sloping down: see rampedRail)
        const n = Math.max(2, Math.ceil(len / 0.25));
        const pts = Array.from({ length: n + 1 }, (_, i) => loopPoint(d0 + ((d1 - d0) * i) / n, ro)).map((q) => [q.x, q.z] as [number, number]);
        const geo = rampedRail(pts, POSITIVE_RAIL, insulators, sleeper!, [!(d0 < 0.01 && acrossToe.ring(s)), true]);
        if (geo) bare.push(geo);
        continue;
      }
      for (const geo of loopSlabGeometry(d0, d1, ro - T.w / 2, ro + T.w / 2, T.h, T.bottom)) g.add(mesh(geo, steel));
      for (const geo of loopSlabGeometry(d0, d1, Math.min(ro - s * 0.06, ro + s * 0.2), Math.max(ro - s * 0.06, ro + s * 0.2), 0.025, coverY)) g.add(mesh(geo, coverMat));
      const n = Math.max(1, Math.floor(len / 4));
      for (let i = 0; i <= n; i++) {
        const d = d0 + ((d1 - d0) * i) / n;
        const q = loopPoint(d, ro);
        const [ox, oz] = loopOut(d);
        postAt(q.x, q.z, -q.psi, new THREE.Vector3(ox, 0, oz).multiplyScalar(s));
      }
    }
  }
  for (const s of [leadSide, -leadSide]) {
    const z = -R + s * T.off;
    for (const [xa, xb] of leadBare ? bareOf(leadBare, s, leadSide) : runs(x0, 0, 0.25, leadOk(s))) {
      const len = xb - xa;
      if (len < MIN_RUN) continue;
      if (!covered) {
        // (an end running on into the tunnel's curve, or across the toe, stays level)
        const n = Math.max(2, Math.ceil(len / 0.25));
        const pts = Array.from({ length: n + 1 }, (_, i) => [xa + (len * i) / n, z] as [number, number]);
        const geo = rampedRail(pts, POSITIVE_RAIL, insulators, sleeper!, [xa > x0 + 0.01, !(xb > -0.01 && acrossToe.lead(s))]);
        if (geo) bare.push(geo);
        continue;
      }
      g.add(box(len, T.h, T.w, steel, (xa + xb) / 2, T.bottom + T.h / 2, z));
      g.add(box(len, 0.025, 0.26, coverMat, (xa + xb) / 2, coverY + 0.0125, z + s * 0.07));
      for (let x = xa + 2; x < xb; x += 4) postAt(x, z, 0, new THREE.Vector3(0, 0, s));
    }
  }
  // Round the tunnel's curve (its centre towards +z: +z of the lead-in is its inside)
  arc(x0, R - leadSide * T.off, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2, -leadSide as 1 | -1, true);
  if (bare.length) {
    const geo = mergeGeometries(bare)!;
    geo.computeVertexNormals();
    g.add(mesh(geo, steel));
  }
  for (const [list, geo] of [[posts, new THREE.BoxGeometry(0.08, coverY - 0.006 - 0.1, 0.08)], [arms, new THREE.BoxGeometry(0.08, 0.02, 0.2)], [insulators, INSULATOR]] as const) {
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

/** London's conductor rails' ends (contact on top): sloping down at 5° to the horizontal, as the DTUP train specification's shoe gear tests have them. */
const RAMP_SLOPE = Math.tan(THREE.MathUtils.degToRad(5));
/** Its insulators at most this far apart (London: about 4.3 m). */
const INSULATOR_PITCH = 4;
/** An insulator under a conductor rail, a unit tall (scaled to each). */
const INSULATOR = new THREE.CylinderGeometry(0.045, 0.055, 1, 10);
/**
 * A length of top-contact conductor rail (its top, height and width) along the points pts ([x, z],
 * a quarter metre or so apart), swept as a rectangle; each end sloping down at RAMP_SLOPE from its top
 * to below the running rails' top, unless it runs on there (ends: false). Insulators under its
 * full height (not its sloping ends), each on a sleeper (`sleeper`), INSULATOR_PITCH or less apart,
 * added to pots. None if under 2 m long.
 */
function rampedRail(pts: [number, number][], rail: { top: number; h: number; w: number }, pots: THREE.Matrix4[], sleeper: SleeperAt, ends: [boolean, boolean] = [true, true]): THREE.BufferGeometry | null {
  if (pts.length < 2) return null;
  const at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = at.at(-1)!;
  if (total < 2) return null;
  const drop = rail.top - RAIL_TOP + 0.03;
  const ramp = drop / RAMP_SLOPE;
  const top = (s: number) => rail.top - drop * Math.max(0, 1 - Math.min(ends[0] ? s : Infinity, ends[1] ? total - s : Infinity) / ramp);
  const pos: number[] = [];
  const idx: number[] = [];
  pts.forEach(([x, z], i) => {
    const [a, b] = [pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [nx, nz] = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    const t = top(at[i]);
    const w = rail.w / 2;
    // (four corners round the section: top left, top right, bottom right, bottom left)
    pos.push(x + nx * w, t, z + nz * w, x - nx * w, t, z - nz * w, x - nx * w, t - rail.h, z - nz * w, x + nx * w, t - rail.h, z + nz * w);
    if (i) {
      const [p, q] = [4 * (i - 1), 4 * i];
      // (its top, sides and underside)
      for (const [u, v] of [[0, 1], [1, 2], [2, 3], [3, 0]]) idx.push(p + u, q + u, p + v, p + v, q + u, q + v);
    }
  });
  // A plate across each end, facing out along it
  const last = 4 * (pts.length - 1);
  idx.push(0, 1, 2, 0, 2, 3, last, last + 2, last + 1, last, last + 3, last + 2);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  // Insulators along its full height, each moved to where a sleeper crosses under it
  const sleeperTop = SLEEPER.top;
  const dummy = new THREE.Object3D();
  const [s0, s1] = [ends[0] ? ramp + 0.3 : 0.3, total - (ends[1] ? ramp + 0.3 : 0.3)];
  const n = Math.max(1, Math.ceil((s1 - s0) / (INSULATOR_PITCH - SLEEPER_PITCH)));
  const used = new Set<string>();
  for (let k = 0; k <= n && s1 > s0; k++) {
    const i0 = Math.max(0, at.findIndex((v) => v >= s0 + ((s1 - s0) * k) / n));
    const [cx, cz, ux, uz] = sleeper(...pts[i0]);
    if (used.has(`${cx},${cz}`)) continue;
    // (the point along it nearest the sleeper's middle line, not onto a slope)
    let best = { i: -1, off: 0.25 };
    for (let i = Math.max(0, i0 - 8); i <= Math.min(pts.length - 1, i0 + 8); i++) {
      const off = Math.abs((pts[i][0] - cx) * uz - (pts[i][1] - cz) * ux);
      if (off < best.off && at[i] >= s0 - 0.25 && at[i] <= s1 + 0.25) best = { i, off };
    }
    if (best.i < 0) continue;
    used.add(`${cx},${cz}`);
    const [x, z] = pts[best.i];
    dummy.position.set(x, (sleeperTop + rail.top - rail.h) / 2, z);
    dummy.scale.set(1, rail.top - rail.h - sleeperTop, 1);
    dummy.updateMatrix();
    pots.push(dummy.matrix.clone());
  }
  return geo.toNonIndexed();
}

/**
 * (four-rail) The negative rail down the middle of every track (each centre line in `lines`: the
 * loop tracks, the lead-ins, the links between them) and round the tunnel's curves (`tunnels`: their
 * radii about (x0, 0)), bare on insulators. It's broken wherever another track's running rail would
 * cross it (its flangeway too), or another track's middle rail would meet it at an angle (a
 * diamond). Where two routes run together (through points, from the toe until they part) each
 * keeps its own, the two overlapping: so through points it runs on between the blades from the toe,
 * and stops only where the other route's rail crosses the middle on its way to the crossing. Each
 * length's ends slope down, so a shoe rides off and on gently, except where the track runs on (a
 * lead-in into its loop at the toe, the loop round past it).
 */
export function buildCentreRail(lines: CentreLine[], x0: number, tunnels: number[], sleeper: SleeperAt): THREE.Group {
  const g = new THREE.Group();
  const C = CENTRE_RAIL;
  const hg = consist.halfGauge;
  // (its top worn bright by the shoes, as the running rails' are by the wheels)
  const steel = polishedTops(plainRailMat());
  const potMat = mat(0x6e5a48, { roughness: 0.6 });
  const STEP = 0.25;
  /** Room a rail and its flangeway need beside it, and two middle rails beside each other. */
  const railRoom = RAIL_W / 2 + FLANGEWAY + C.w / 2 + 0.03;
  const middleRoom = C.w + 0.1;
  /** How far either side a route must stay within this track's rails to be running together with it (not crossing it). */
  const TOGETHER = 3;
  /**
   * How far (x, z) is from a line, only along its length (Infinity beyond its ends: a lead-in stops at
   * the toe, where its loop takes over; a link where it leaves or joins a track).
   */
  const within = (l: CentreLine, x: number, z: number): number => {
    if ('lead' in l) return x > 0 ? Infinity : Math.abs(z - l.lead);
    if ('loop' in l) return distanceTo(l, x, z);
    let d = Infinity;
    // (along each segment, its own ends included give or take rounding; round each bend, for a point
    // off its corner, past one segment and short of the next)
    const ts = l.pts.slice(1).map(([bx, bz], i) => {
      const [ax, az] = l.pts[i];
      const t = ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2);
      if (t > -1e-6 && t < 1 + 1e-6) d = Math.min(d, Math.hypot(x - ax - t * (bx - ax), z - az - t * (bz - az)));
      return t;
    });
    for (let i = 1; i < ts.length; i++) if (ts[i - 1] >= 1 && ts[i] <= 0) d = Math.min(d, Math.hypot(x - l.pts[i][0], z - l.pts[i][1]));
    return d;
  };
  /** Whether a point p on a line is clear of the other lines; back and ahead: its points TOGETHER either side along it. */
  const clear = (own: CentreLine, p: [number, number], back: [number, number], ahead: [number, number]) =>
    lines.every((l) => {
      if (l === own) return true;
      const d = within(l, ...p);
      // (running together where it's inside this track's rails either side, or not there at all)
      const inside = (q: [number, number]) => within(l, ...q) < hg - railRoom || within(l, ...q) === Infinity;
      if (d < hg - railRoom && inside(back) && inside(ahead)) return true;
      return Math.abs(d - hg) > railRoom && d > middleRoom;
    });
  const parts: THREE.BufferGeometry[] = [];
  const pots: THREE.Matrix4[] = [];
  /**
   * The lengths along a centre line, sampled as points(i) for i up to n (`spacing` apart), where it's
   * clear; a length reaching the line's start or end stays level there if the track runs on (runsOn).
   */
  const runs = (own: CentreLine, n: number, point: (i: number) => [number, number], spacing = STEP, runsOn: [boolean, boolean] = [false, false]) => {
    let run: [number, number][] = [];
    let from = 0;
    const k = Math.max(1, Math.round(TOGETHER / spacing));
    const lay = (to: number) => {
      const geo = rampedRail(run, C, pots, sleeper, [!(from === 0 && runsOn[0]), !(to === n && runsOn[1])]);
      if (geo) parts.push(geo);
    };
    for (let i = 0; i <= n; i++) {
      const p = point(i);
      if (clear(own, p, point(Math.max(0, i - k)), point(Math.min(n, i + k)))) {
        if (!run.length) from = i;
        run.push(p);
      } else if (run.length) {
        lay(i - 1);
        run = [];
      }
    }
    if (run.length) lay(n);
  };
  for (const l of lines) {
    if ('loop' in l) {
      const n = Math.ceil(loopLength() / STEP);
      // (from the toe round to it again: a length across the toe joins up there)
      runs(
        l,
        n,
        (i) => {
          const q = loopPoint((i / n) * loopLength(), l.loop);
          return [q.x, q.z];
        },
        STEP,
        [true, true],
      );
    } else if ('lead' in l) {
      const n = Math.ceil(-x0 / STEP);
      // (on into the tunnel's curve behind, into its loop at the toe)
      runs(l, n, (i) => [x0 + (-x0 * i) / n, l.lead], STEP, [true, true]);
    } else {
      const pts = l.pts;
      runs(l, pts.length - 1, (i) => pts[i], 1); // (its points a metre apart)
    }
  }
  const geo = mergeGeometries(parts);
  if (geo) {
    geo.computeVertexNormals();
    g.add(mesh(geo, steel));
  }
  // Round the tunnel's curves, nothing else there: dark, as the tunnel is
  for (const r of tunnels) {
    const arc = arcSlabGeometry(r - C.w / 2, r + C.w / 2, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2, C.h, C.top - C.h).translate(x0, 0, 0);
    g.add(mesh(darkenInTunnel(arc, x0, r), tunnelFog(new THREE.MeshBasicMaterial({ color: steel.color, vertexColors: true }))));
  }
  if (pots.length) {
    const im = new THREE.InstancedMesh(INSULATOR, potMat, pots.length);
    pots.forEach((m, i) => im.setMatrixAt(i, m));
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
/** A tram's mast arm (see tramMast): how far above the contact wire, and how far out past the furthest wire it reaches. */
const TRAM_ARM = { above: 0.6, beyond: 0.3 };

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
  /** Wire spans through support points: contact wire, plus supporting wire and droppers if `full` (a tram's: the contact wire alone, as on most tramways). */
  const buildWire = (pts: THREE.Vector3[], full: boolean, closed: boolean) => {
    full &&= !tramStops();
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
  const masts: [number, number, THREE.Vector3[]][] = [];
  /** A mast at (mx, mz) carrying the wire point w; returns it, for a tram's to carry the other track's too. */
  const mast = (mx: number, mz: number, w: THREE.Vector3) => {
    const m: (typeof masts)[number] = [mx, mz, [w]];
    masts.push(m);
    return m;
  };
  /**
   * A mast at (mx, mz) carrying the wire points ws: a railway's with a cantilever over to its one;
   * a tram's a pole with an arm reaching out over them all, each wire hung from it, and a stay.
   */
  const buildMast = (mx: number, mz: number, ws: THREE.Vector3[]) => {
    const far = ws.reduce((f, w) => (Math.hypot(w.x - mx, w.z - mz) > Math.hypot(f.x - mx, f.z - mz) ? w : f));
    if (tramStops()) return tramMast(mx, mz, ws, far);
    const w = far;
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
  /** (a tram's: see buildMast) Its arm TRAM_ARM.above the contact wire, out past the furthest wire point `far`. */
  const tramMast = (mx: number, mz: number, ws: THREE.Vector3[], far: THREE.Vector3) => {
    post(mx, mz, far.x, far.z);
    const [dx, dz] = [far.x - mx, far.z - mz];
    const len = Math.hypot(dx, dz);
    const [ux, uz] = [dx / len, dz / len];
    const armY = CONTACT_WIRE_Y + TRAM_ARM.above;
    const reach = len + TRAM_ARM.beyond;
    rod(v(mx, armY, mz), v(mx + ux * reach, armY, mz + uz * reach), 0.04, steel);
    // (the stay: from the pole's top to most of the way out)
    rod(v(mx, top - 0.1, mz), v(mx + ux * reach * 0.8, armY, mz + uz * reach * 0.8), 0.012, wireMat);
    // (each wire hung from the arm, level with it along the arm)
    for (const w of ws) {
      const t = (w.x - mx) * ux + (w.z - mz) * uz;
      rod(v(w.x, CONTACT_WIRE_Y, w.z), v(mx + ux * t, armY, mz + uz * t), 0.015, steel);
    }
  };

  // Where masts may not stand
  const nearLeadIn = (x: number, z: number) => Math.abs(z + R) < MAST_OFFSET - 0.4 && x > terrain.portalX - 2 && x < 3;
  const nearRing = (x: number, z: number) => Math.abs(loopNearest(x, z).o) < MAST_OFFSET - 0.4;
  const onHill = (x: number, z: number) => terrain.height(x, z) - GROUND_Y > 0.3; // (above the flat ground)
  /** How far from d to d0 round the loop, either way. */
  const apart = (d: number, d0: number) => Math.abs(mod(d - d0 + loopLength() / 2, loopLength()) - loopLength() / 2);
  /** Whether level with d, a track o out from the train's has a platform beside it (a station's length along that track: less along the train's, round a curve further out). */
  const onRingPlatform = (d: number, o: number) =>
    stations.some((st) => apart(d, st.d) < (consist.length / 2 + RAMP_LEN + 1.5) / (1 + (loopRadius(st.d) ? o / loopRadius(st.d) : 0)));
  const atHome = (x: number) => Math.abs(x - homeX) < consist.length / 2 + RAMP_LEN + 1.5;
  const onHomePlatform = (x: number, z: number) => atHome(x) && z < -R && z > -R - HOME_PLATFORM_INNER - BUILDING.d - 1;
  /** (two tracks) Clear of every track. */
  const clearOfTracks = (x: number, z: number) => !two || two.lines.every((l) => distanceTo(l, x, z) > MAST_OFFSET - 0.4);
  /** On the ballast: the ring's bed (between the tracks too, with two) or the lead-in's. */
  const outerR = R + (two?.s ?? 0);
  const onBed = (x: number, z: number) =>
    ((n) => n.o > -loopReach(n.d).inner && n.o < outerR - R + loopReach(n.d).outer)(loopNearest(x, z)) ||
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
  const keepClear = BUILDING.w / 2 + 1.5;
  const clearOfStations = (d: number) => {
    for (const st of stations) {
      const off = mod(d - st.d + loopLength() / 2, loopLength()) - loopLength() / 2;
      if (Math.abs(off) < keepClear) return st.d + (off >= 0 ? keepClear : -keepClear);
    }
    return d;
  };

  /**
   * The wire and its masts for the track of ring radius r (lead-in along z = −r): round the
   * ring, along the lead-in, and (contact wire only) into the tunnel. With one track the masts
   * stand outside the ring where they can (else inside, off the platforms) and either side of
   * the lead-in; with two, each track's stand on its own outer side (`side`: +1 outside the
   * ring and towards −z of the lead-in, −1 the other way), on the platforms at stations.
   */
  /** (a tram's two tracks) Each support of the train's track: where along (d round the loop, or x on the lead-in) and its mast, if not a portal's; the outer track's wire hangs from the same. */
  type Supports = { ring: { d: number; out: number; mast: (typeof masts)[number] | null }[]; lead: { x: number; mast: (typeof masts)[number] }[] };
  const trackWire = (r: number, side: 1 | -1 | null, shared?: Supports): Supports => {
    const used: Supports = { ring: [], lead: [] };
    // Round the loop (this track o out from the train's): round each corner as few supports as
    // the curve allows, the wire pulled outwards at each; along each straight long spans, an even
    // number, the wire zigzagging either side of the centre (outwards at the corners' supports)
    const o = r - R;
    const ringSupports = loopParts(0, loopLength()).flatMap(({ d0, d1, r: rc }) => {
      const len = loopTrackLength(d0, d1, o);
      const n = rc ? Math.ceil(len / (curveSpan(rc + o) * 0.75)) : 2 * Math.ceil(len / MAX_SPAN / 2);
      const nudge = rc ? (0.1 * curveSpan(rc + o) * rc) / (rc + o) : 0.1 * MAX_SPAN;
      return Array.from({ length: n }, (_, k) => ({ d: d0 + ((d1 - d0) * k) / n, out: rc || k % 2 === 0 ? 1 : -1, nudge }));
    });
    /** Where a mast for the support level with d can stand, if anywhere. */
    const ringMast = (d: number): [number, number] | null => {
      const at = (mo: number): [number, number] => {
        const q = loopPoint(d, mo);
        return [q.x, q.z];
      };
      if (side === null) {
        const out = at(o + MAST_OFFSET);
        if (!nearLeadIn(...out) && !onHill(...out)) return out;
        const inside = at(o - MAST_OFFSET);
        return !nearLeadIn(...inside) && !onRingPlatform(d, o) ? inside : null;
      }
      const platform = onRingPlatform(d, o) ? (side > 0 ? OUTER_PLATFORM_EDGE : PLATFORM_OUTER) + backDepth : null;
      const m = at(o + side * (platform ?? MAST_OFFSET));
      return clearOfTracks(...m) && !onHill(...m) ? m : null;
    };
    /** Failing that, a portal: a post each side, as near as one can stand, and a beam between. */
    const ringPortal = (d: number): [[number, number], [number, number]] | null => {
      const q = loopPoint(d, o);
      const [c, s] = loopOut(d);
      const [p0, p1] = [postOut(q.x, q.z, c, s), postOut(q.x, q.z, -c, -s)];
      return p0 && p1 ? [p0, p1] : null;
    };
    // A support whose mast can't stand there moves along to the nearest place it can (the wire
    // only bends at a support), else is carried by a portal
    const ringPts: THREE.Vector3[] = [];
    const wireAt = (d: number, out: number) => {
      const q = loopPoint(d, o + out * wireStagger());
      return v(q.x, CONTACT_WIRE_Y, q.z);
    };
    if (shared)
      shared.ring.forEach(({ d, out, mast: m }) => {
        ringPts.push(wireAt(d, out));
        m?.[2].push(ringPts[ringPts.length - 1]);
      });
    else
      for (const { d: d0, out, nudge } of ringSupports) {
        const d = [0, 1, -1, 2, -2, 3, -3].map((j) => clearOfStations(d0 + j * nudge)).find((d) => ringMast(d));
        if (d !== undefined) {
          ringPts.push(wireAt(d, out));
          used.ring.push({ d, out, mast: mast(...ringMast(d)!, ringPts[ringPts.length - 1]) });
          continue;
        }
        const portal = ringPortal(clearOfStations(d0));
        if (!portal) continue;
        ringPts.push(wireAt(clearOfStations(d0), out));
        used.ring.push({ d: clearOfStations(d0), out, mast: null });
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
    if (shared)
      shared.lead.forEach(({ x, mast: m }, k) => {
        const w = v(x, CONTACT_WIRE_Y, -r + (k % 2 ? 1 : -1) * wireStagger());
        leadPts.push(w);
        m[2].push(w);
      });
    else
      for (let k = 0; k < leadN; k++) {
        // As on the ring, a support moves along to where its mast can stand
        const x0 = leadFrom + (-leadFrom * k) / leadN;
        const x = [0, 1, -1, 2, -2, 3, -3].map((j) => x0 + j * 0.1 * MAX_SPAN).find((x) => leadMast(x) !== null);
        if (x === undefined) continue;
        const w = v(x, CONTACT_WIRE_Y, -r + (k % 2 ? 1 : -1) * wireStagger());
        leadPts.push(w);
        used.lead.push({ x, mast: mast(x, leadMast(x)!, w) });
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
    return used;
  };
  /** Portals' posts, in plan. */
  const portals: [[number, number], [number, number]][] = [];
  /** Each track's ring and lead-in wires (the ring's closed). */
  const trackWires: [THREE.Vector3[], boolean][] = [];
  /** Where wires are clamped together: the point, and the directions the wires leave it in. */
  const clamps: [THREE.Vector3, THREE.Vector3[]][] = [];
  if (two) {
    // (a tram's: one mast for both, beside the train's track, its arm across both)
    const supports = trackWire(R, -1);
    trackWire(R + two.s, 1, tramStops() ? supports : undefined);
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
      // (square to the tracks there: to the loop's, or to the lead-ins' where they're nearer)
      const near = loopNearest(mx, mz);
      const [nx, nz] = Math.abs(near.o) < Math.min(Math.abs(mz + R), Math.abs(mz + outerR)) ? loopOut(near.d) : [0, 1];
      const [p0, p1] = [postOut(mx, mz, nx, nz), postOut(mx, mz, -nx, -nz)];
      const beside = [p0, p1].find((m) => m && Math.hypot(m[0] - mx, m[1] - mz) < MAST_OFFSET + 0.1);
      if (beside && !crowded(beside)) mast(...beside, inner[k]);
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
      const [mx, mz, ws] = masts[i];
      const { t, off } = under(v(mx, 0, mz));
      const nearPost = Math.min(Math.hypot(mx - x0, mz - z0), Math.hypot(mx - x1, mz - z1)) < 3;
      const spanned = ws.every((w) => under(w).t > 0 && under(w).t < 1); // (else nothing would take its place)
      if (!spanned || (!nearPost && !(t > 0 && t < 1 && Math.abs(off) < 2))) continue;
      // (each wire it carries: the points either side, if it's not a wire's end, which keeps its mast)
      const around = ws.map((w) => {
        const [pts, , closed] = wires.find(([pts]) => pts.includes(w))!;
        const k = pts.indexOf(w);
        return [pts[closed ? (k + pts.length - 1) % pts.length : k - 1], pts[closed ? (k + 1) % pts.length : k + 1]];
      });
      if (around.some(([prev, next]) => !prev || !next)) continue;
      masts.splice(i, 1);
      ws.forEach((w, j) => {
        const d = around[j][1].clone().sub(around[j][0]);
        w.addScaledVector(d, -under(w).off / ((d.x * bz - d.z * bx) / Math.sqrt(len2)));
      });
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
