import * as THREE from 'three';
import { mat, mod, TAU } from './util';
import { consist } from './trains/consist';
import { scissorsOffset, JUNCTION_END, junctionStart, sharedTimbersFrom, SLEEPER, SLEEPER_GAP, SLEEPER_PITCH } from './layout';
import { loopDAt, loopLength, loopPoint, loopTrackLength, STRAIGHT_STATIONS } from './loop';
import { type Link } from './track';
import { ringZ, ringGap, junctionShift } from './trackLines';

// ---------------------------------------------------------------------------
// Sleepers: square to the track round the loop, shared timbers through the junction.
// ---------------------------------------------------------------------------

/** A sleeper's width along the track. */
export const SLEEPER_W = 0.451;

/**
 * Sleepers for the loop (square to it), the lead-in and the junction, for the train's track
 * (corner radius R, lead-in along z = −R, in the junction's frame) and, with two tracks, the
 * outer one (radius R2, along z = −R2) with the slip between the train's lead-in and the outer
 * ring. Along the lead-in and through the junction they're square to the straight, and tracks
 * that come within a sleeper's length of each other share one long timber.
 */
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
      // (from the loop's nearest sleeper; with none left between the junction's ends, from where they'd stop)
      const anchor = ts.reduce((p, t) => (Math.abs(t - from) < Math.abs(p - from) ? t : p), ts[0] ?? from);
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
