import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { tunnelFog } from './terrain';
import { arcSlabGeometry, box, mat, mesh, mod } from './util';
import { CENTRE_RAIL, POSITIVE_RAIL, FLANGEWAY, RAIL_TOP, RAIL_W, THIRD_RAIL } from './railway';
import { halfGauge } from './lineNeeds';
import { state } from './state';
import { RAMP_LEN, SLEEPER, SLEEPER_PITCH, stationLength, tangentYaw, TUNNEL_BEND } from './layout';
import { stations } from './stations';
import { loopLength, loopOut, loopPoint, loopRadius, loopShape, loopSlabGeometry, loopTrackLength } from './loop';
import { type CentreLine, distanceTo } from './trackLines';
import { type SleeperAt } from './sleepers';
import { polishedTops, plainRailMat, darkenInTunnel } from './railMaterials';

// ---------------------------------------------------------------------------
// Conductor rails: a third rail beside the track, or a centre rail between the running rails.
// ---------------------------------------------------------------------------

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
  const room = covered ? T.off + 0.5 : halfGauge() + RAIL_W / 2 + FLANGEWAY + T.w / 2 + 0.1;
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
  /** How far either side of a station's middle its platforms (and ramps) reach, the track curving with radius r there (0: straight). */
  const station = (r = 0) => stationLength(r) / 2 + RAMP_LEN + 1;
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
      return Math.abs(mod(d - st.d + loopLength() / 2, loopLength()) - loopLength() / 2) < station(r) / (1 + (r ? o / r : 0));
    });
  // Each side's rail where it's clear; where the usual side's isn't, the other side's, if that is and
  // no platform is beside the track there. (Bare, London's: the other side's starts and ends far
  // enough beyond the usual side's for each to be at full height where the other slopes, so a shoe
  // always has one.)
  const swap = covered ? 0 : (2 * (POSITIVE_RAIL.top - RAIL_TOP + 0.03)) / RAMP_SLOPE + 0.5;
  const blockedNear = (clearAt: (t: number) => boolean) => (t: number) => !clearAt(t) || [-1, -0.5, 0.5, 1].some((k) => swap > 0 && !clearAt(t + k * swap));
  const ringOk = (s: number) => (s === ringSide ? ringClear(s) : (d: number) => blockedNear(ringClear(ringSide))(d) && ringClear(s)(d) && !atStation(d));
  const leadOk = (s: number) => (s === leadSide ? leadClear(s) : (x: number) => blockedNear(leadClear(leadSide))(x) && leadClear(s)(x) && Math.abs(x - homeX) > station());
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
  const leadBare = covered ? null : bareRuns(x0, 0, 0.25, leadClear(leadSide), (x) => leadClear(-leadSide)(x) && Math.abs(x - homeX) > station());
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

/** London's conductor rails' ends (contact on top): sloping down at 5° to the horizontal. */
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
  const hg = halfGauge();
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
