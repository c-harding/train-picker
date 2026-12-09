import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Terrain } from './terrain';
import { mat, mod } from './util';
import { CONTACT_WIRE_Y } from './railway';
import { needs, trainLength } from './lineNeeds';
import { GROUND_Y, loopReach, OUTER_PLATFORM_EDGE, CLEARANCE, HOME_PLATFORM_INNER, HOME_PLATFORM_OUTER, PLATFORM_INNER, PLATFORM_OUTER, RAMP_LEN, stationLength, TUNNEL_BEND } from './layout';
import { BUILDING, stations } from './stations';
import { loopLength, loopNearest, loopOut, loopParts, loopPoint, loopRadius, loopTrackLength } from './loop';
import { tramStops } from './tramStop';
import { type CentreLine, distanceTo } from './trackLines';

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
const MESS_Y = CONTACT_WIRE_Y + SYSTEM_HEIGHT;
const POST_TOP = MESS_Y + 0.6;

/**
 * Longest span on a curve of radius R: the wire runs straight between supports,
 * so mid-span it drifts inwards by span² / 8R. Pulled the stagger outwards at the
 * supports, it may drift to the stagger inside the centre, so span² / 8R ≤ 2·stagger.
 */
const curveSpan = (R: number) => Math.min(MAX_SPAN, Math.sqrt(16 * R * needs().power.stagger));

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

type Pt = [number, number];
/** Two tracks: their spacing, every track's centre line, and the near home platform's edge from the train's track. */
type TwoTracks = { s: number; lines: CentreLine[]; homeNear: number };
/** Support points, whether it has a supporting wire and droppers (see buildWire), whether it closes on itself. */
type Wire = [THREE.Vector3[], boolean, boolean];
/** A mast's place in plan and the wire points it carries. */
type Mast = [number, number, THREE.Vector3[]];
/** A portal's posts, in plan. */
type Portal = [Pt, Pt];
/** (a tram's two tracks) Each support of the train's track: where along (d round the loop, or x on the lead-in) and its mast, if not a portal's; the outer track's wire hangs from the same. */
type Supports = { ring: { d: number; out: number; mast: Mast | null }[]; lead: { x: number; mast: Mast }[] };

/** Everything the overhead line's pieces add to while it's planned and built. */
interface Overhead {
  R: number;
  terrain: Terrain;
  two: TwoTracks | null;
  site: Siting;
  steel: THREE.Material;
  wireMat: THREE.Material;
  parts: { geo: THREE.BufferGeometry; m: THREE.Material }[];
  /** Wires, built once every support is known (a portal adds supports to the wires under it). */
  wires: Wire[];
  /** Masts, built once the portals are known (one standing in a portal's way gives way to it). */
  masts: Mast[];
  portals: Portal[];
  /** Each track's ring and lead-in wires (the ring's closed). */
  trackWires: [THREE.Vector3[], boolean][];
  /** Where wires are clamped together: the point, and the directions the wires leave it in. */
  clamps: [THREE.Vector3, THREE.Vector3[]][];
}

/**
 * Contact wire, supporting wire with droppers, and masts with cantilever arms over
 * the track: round the ring, along the lead-in, and (contact wire only) into the tunnel.
 */
export function buildCatenary(R: number, terrain: Terrain, homeX: number, two: TwoTracks | null): THREE.Group {
  const ctx: Overhead = {
    R,
    terrain,
    two,
    site: siting(R, terrain, homeX, two),
    steel: mat(0x8c9196, { metalness: 0.6, roughness: 0.45 }),
    wireMat: mat(0x6b5a45, { metalness: 0.5, roughness: 0.5 }),
    parts: [],
    wires: [],
    masts: [],
    portals: [],
    trackWires: [],
    clamps: [],
  };
  if (two) {
    // (a tram's: one mast for both, beside the train's track, its arm across both)
    const supports = trackWire(ctx, R, -1);
    trackWire(ctx, R + two.s, 1, tramStops() ? supports : undefined);
  } else trackWire(ctx, R, null);
  for (const xo of (two?.lines ?? []).filter((l) => 'pts' in l) as { pts: Pt[] }[]) linkWire(ctx, xo);
  clampCrossings(ctx);
  for (const portal of ctx.portals) portalSpan(ctx, portal);
  for (const m of ctx.masts) buildMast(ctx, ...m);
  for (const w of ctx.wires) buildWire(ctx, ...w);
  return mergeParts(ctx);
}

/** Where segments ab and cd cross: as fractions t along ab and u along cd (unbounded), or null if parallel. */
function segmentsCross([ax, az]: Pt, [bx, bz]: Pt, [cx, cz]: Pt, [dx, dz]: Pt): { t: number; u: number } | null {
  const den = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
  if (Math.abs(den) < 1e-9) return null;
  const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / den;
  const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / den;
  return { t, u };
}

/** A thin cylinder between two points. */
function rod(ctx: Overhead, a: THREE.Vector3, b: THREE.Vector3, r: number, m: THREE.Material) {
  const len = a.distanceTo(b);
  if (len < 1e-4) return;
  const geo = new THREE.CylinderGeometry(r, r, len, 6);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
  geo.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  ctx.parts.push({ geo, m });
}

/** A pole at (x, z), its faces square to the way it carries something (towards (tx, tz)). */
function post(ctx: Overhead, x: number, z: number, tx: number, tz: number) {
  ctx.parts.push({ geo: new THREE.BoxGeometry(0.22, POST_TOP, 0.22).rotateY(Math.atan2(tx - x, tz - z)).translate(x, POST_TOP / 2, z), m: ctx.steel });
}

/** A mast at (mx, mz) carrying the wire point w, to be built later; returns it, for a tram's to carry the other track's too. */
function mast(ctx: Overhead, mx: number, mz: number, w: THREE.Vector3): Mast {
  const m: Mast = [mx, mz, [w]];
  ctx.masts.push(m);
  return m;
}

/** Wire spans through support points: contact wire, plus supporting wire and droppers if `full` (a tram's: the contact wire alone, as on most tramways). */
function buildWire(ctx: Overhead, pts: THREE.Vector3[], full: boolean, closed: boolean) {
  full &&= !tramStops();
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    rod(ctx, a, b, 0.015, ctx.wireMat);
    if (!full) continue;
    const am = v(a.x, MESS_Y, a.z);
    const bm = v(b.x, MESS_Y, b.z);
    rod(ctx, am, bm, 0.012, ctx.wireMat);
    const drops = Math.max(2, Math.round(a.distanceTo(b) / 6));
    for (let k = 1; k < drops; k++) {
      const t = k / drops;
      const c = a.clone().lerp(b, t);
      rod(ctx, c, v(c.x, MESS_Y, c.z), 0.006, ctx.wireMat);
    }
  }
}

/**
 * A mast at (mx, mz) carrying the wire points ws: a railway's with a cantilever over to its one;
 * a tram's a pole with an arm reaching out over them all, each wire hung from it, and a stay.
 */
function buildMast(ctx: Overhead, mx: number, mz: number, ws: THREE.Vector3[]) {
  const far = ws.reduce((f, w) => (Math.hypot(w.x - mx, w.z - mz) > Math.hypot(f.x - mx, f.z - mz) ? w : f));
  if (tramStops()) return tramMast(ctx, mx, mz, ws, far);
  const w = far;
  post(ctx, mx, mz, w.x, w.z);
  // Cantilever: an arm at the supporting wire's height, a registration arm to the
  // contact wire, and a brace
  const dx = w.x - mx;
  const dz = w.z - mz;
  const len = Math.hypot(dx, dz);
  const ux = dx / len;
  const uz = dz / len;
  const over = v(w.x + ux * 0.3, MESS_Y, w.z + uz * 0.3);
  rod(ctx, v(mx, MESS_Y, mz), over, 0.04, ctx.steel);
  rod(ctx, v(mx, CONTACT_WIRE_Y + 0.25, mz), v(w.x, CONTACT_WIRE_Y + 0.02, w.z), 0.03, ctx.steel);
  rod(ctx, v(mx, CONTACT_WIRE_Y + 0.25, mz), v(mx + ux * len * 0.6, MESS_Y, mz + uz * len * 0.6), 0.03, ctx.steel);
}

/** (a tram's: see buildMast) Its arm TRAM_ARM.above the contact wire, out past the furthest wire point `far`. */
function tramMast(ctx: Overhead, mx: number, mz: number, ws: THREE.Vector3[], far: THREE.Vector3) {
  post(ctx, mx, mz, far.x, far.z);
  const [dx, dz] = [far.x - mx, far.z - mz];
  const len = Math.hypot(dx, dz);
  const [ux, uz] = [dx / len, dz / len];
  const armY = CONTACT_WIRE_Y + TRAM_ARM.above;
  const reach = len + TRAM_ARM.beyond;
  rod(ctx, v(mx, armY, mz), v(mx + ux * reach, armY, mz + uz * reach), 0.04, ctx.steel);
  // (the stay: from the pole's top to most of the way out)
  rod(ctx, v(mx, POST_TOP - 0.1, mz), v(mx + ux * reach * 0.8, armY, mz + uz * reach * 0.8), 0.012, ctx.wireMat);
  // (each wire hung from the arm, level with it along the arm)
  for (const w of ws) {
    const t = (w.x - mx) * ux + (w.z - mz) * uz;
    rod(ctx, v(w.x, CONTACT_WIRE_Y, w.z), v(mx + ux * t, armY, mz + uz * t), 0.015, ctx.steel);
  }
}

type Siting = ReturnType<typeof siting>;
/** Where masts and portals' posts may stand. */
function siting(R: number, terrain: Terrain, homeX: number, two: TwoTracks | null) {
  const nearLeadIn = (x: number, z: number) => Math.abs(z + R) < MAST_OFFSET - 0.4 && x > terrain.portalX - 2 && x < 3;
  const nearRing = (x: number, z: number) => Math.abs(loopNearest(x, z).o) < MAST_OFFSET - 0.4;
  const onHill = (x: number, z: number) => terrain.height(x, z) - GROUND_Y > 0.3; // (above the flat ground)
  /** How far from d to d0 round the loop, either way. */
  const apart = (d: number, d0: number) => Math.abs(mod(d - d0 + loopLength() / 2, loopLength()) - loopLength() / 2);
  /** Whether level with d, a track o out from the train's has a platform beside it (a station's length along that track: less along the train's, round a curve further out). */
  const onRingPlatform = (d: number, o: number) =>
    stations.some((st) => apart(d, st.d) < (stationLength(loopRadius(st.d)) / 2 + RAMP_LEN + 1.5) / (1 + (loopRadius(st.d) ? o / loopRadius(st.d) : 0)));
  const atHome = (x: number) => Math.abs(x - homeX) < trainLength() / 2 + RAMP_LEN + 1.5;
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
  const postOut = (x: number, z: number, ux: number, uz: number): Pt | null => {
    let found: Pt | null = null;
    for (let o = MAST_OFFSET + 16; o >= MAST_OFFSET; o -= 0.5) {
      const m: Pt = [x + ux * o, z + uz * o];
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
  return { homeX, nearLeadIn, nearRing, onHill, onRingPlatform, atHome, onHomePlatform, clearOfTracks, postOut, backDepth, clearOfStations };
}

/**
 * The wire and its masts for the track of ring radius r (lead-in along z = −r): round the
 * ring, along the lead-in, and (contact wire only) into the tunnel. With one track the masts
 * stand outside the ring where they can (else inside, off the platforms) and either side of
 * the lead-in; with two, each track's stand on its own outer side (`side`: +1 outside the
 * ring and towards −z of the lead-in, −1 the other way), on the platforms at stations.
 */
function trackWire(ctx: Overhead, r: number, side: 1 | -1 | null, shared?: Supports): Supports {
  const used: Supports = { ring: [], lead: [] };
  const ringPts = ringWire(ctx, r, side, shared, used.ring);
  ctx.wires.push([ringPts, true, true]);
  ctx.trackWires.push([ringPts, true]);
  const leadPts = leadWire(ctx, r, side, shared, used.lead);
  // The junction end is the ring's support there, so both wires meet on its arm
  leadPts.push(ringPts[0]);
  ctx.wires.push([leadPts, true, false]);
  ctx.trackWires.push([leadPts, false]);
  tunnelWire(ctx, r, leadPts[0]);
  return used;
}

/** (see trackWire) The ring's support points, recording each in `used` with its mast. */
function ringWire(ctx: Overhead, r: number, side: 1 | -1 | null, shared: Supports | undefined, used: Supports['ring']): THREE.Vector3[] {
  const { site } = ctx;
  // Round the loop (this track o out from the train's): round each corner as few supports as
  // the curve allows, the wire pulled outwards at each; along each straight long spans, an even
  // number, the wire zigzagging either side of the centre (outwards at the corners' supports)
  const o = r - ctx.R;
  const ringSupports = loopParts(0, loopLength()).flatMap(({ d0, d1, r: rc }) => {
    const len = loopTrackLength(d0, d1, o);
    const n = rc ? Math.ceil(len / (curveSpan(rc + o) * 0.75)) : 2 * Math.ceil(len / MAX_SPAN / 2);
    const nudge = rc ? (0.1 * curveSpan(rc + o) * rc) / (rc + o) : 0.1 * MAX_SPAN;
    return Array.from({ length: n }, (_, k) => ({ d: d0 + ((d1 - d0) * k) / n, out: rc || k % 2 === 0 ? 1 : -1, nudge }));
  });
  /** Where a mast for the support level with d can stand, if anywhere. */
  const ringMast = (d: number): Pt | null => {
    const at = (mo: number): Pt => {
      const q = loopPoint(d, mo);
      return [q.x, q.z];
    };
    if (side === null) {
      const out = at(o + MAST_OFFSET);
      if (!site.nearLeadIn(...out) && !site.onHill(...out)) return out;
      const inside = at(o - MAST_OFFSET);
      return !site.nearLeadIn(...inside) && !site.onRingPlatform(d, o) ? inside : null;
    }
    const platform = site.onRingPlatform(d, o) ? (side > 0 ? OUTER_PLATFORM_EDGE : PLATFORM_OUTER) + site.backDepth : null;
    const m = at(o + side * (platform ?? MAST_OFFSET));
    return site.clearOfTracks(...m) && !site.onHill(...m) ? m : null;
  };
  /** Failing that, a portal: a post each side, as near as one can stand, and a beam between. */
  const ringPortal = (d: number): Portal | null => {
    const q = loopPoint(d, o);
    const [c, s] = loopOut(d);
    const [p0, p1] = [site.postOut(q.x, q.z, c, s), site.postOut(q.x, q.z, -c, -s)];
    return p0 && p1 ? [p0, p1] : null;
  };
  // A support whose mast can't stand there moves along to the nearest place it can (the wire
  // only bends at a support), else is carried by a portal
  const ringPts: THREE.Vector3[] = [];
  const wireAt = (d: number, out: number) => {
    const q = loopPoint(d, o + out * needs().power.stagger);
    return v(q.x, CONTACT_WIRE_Y, q.z);
  };
  if (shared)
    shared.ring.forEach(({ d, out, mast: m }) => {
      ringPts.push(wireAt(d, out));
      m?.[2].push(ringPts[ringPts.length - 1]);
    });
  else
    for (const { d: d0, out, nudge } of ringSupports) {
      const d = [0, 1, -1, 2, -2, 3, -3].map((j) => site.clearOfStations(d0 + j * nudge)).find((d) => ringMast(d));
      if (d !== undefined) {
        ringPts.push(wireAt(d, out));
        used.push({ d, out, mast: mast(ctx, ...ringMast(d)!, ringPts[ringPts.length - 1]) });
        continue;
      }
      const portal = ringPortal(site.clearOfStations(d0));
      if (!portal) continue;
      ringPts.push(wireAt(site.clearOfStations(d0), out));
      used.push({ d: site.clearOfStations(d0), out, mast: null });
      ctx.portals.push(portal);
    }
  return ringPts;
}

/** (see trackWire) The lead-in's support points short of the junction: straight, so long spans, zigzagging either side of the centre. */
function leadWire(ctx: Overhead, r: number, side: 1 | -1 | null, shared: Supports | undefined, used: Supports['lead']): THREE.Vector3[] {
  const { site } = ctx;
  const leadFrom = ctx.terrain.portalX + 2;
  const leadN = Math.max(1, Math.ceil(-leadFrom / MAX_SPAN));
  const leadPts: THREE.Vector3[] = [];
  /** Where (z) a mast for the support at x can stand, if anywhere. */
  const leadMast = (x: number): number | null => {
    if (side === null) return [1, -1].map((s) => -r + s * MAST_OFFSET).find((mz) => !site.nearRing(x, mz) && !site.onHill(x, mz) && !site.onHomePlatform(x, mz)) ?? null;
    // (the home platforms: the near one's edge homeNear from the train's track, the far one's
    // HOME_PLATFORM_OUTER from it, beyond the outer track; clear of the building on the far one)
    const platform = site.atHome(x) ? (side > 0 ? HOME_PLATFORM_OUTER - (r - ctx.R) : ctx.two!.homeNear) + site.backDepth : null;
    if (platform !== null && side > 0 && Math.abs(x - site.homeX) < BUILDING.w / 2 + 1.5) return null;
    const mz = -r - side * (platform ?? MAST_OFFSET);
    return site.clearOfTracks(x, mz) && !site.onHill(x, mz) ? mz : null;
  };
  if (shared)
    shared.lead.forEach(({ x, mast: m }, k) => {
      const w = v(x, CONTACT_WIRE_Y, -r + (k % 2 ? 1 : -1) * needs().power.stagger);
      leadPts.push(w);
      m[2].push(w);
    });
  else
    for (let k = 0; k < leadN; k++) {
      // As on the ring, a support moves along to where its mast can stand
      const x0 = leadFrom + (-leadFrom * k) / leadN;
      const x = [0, 1, -1, 2, -2, 3, -3].map((j) => x0 + j * 0.1 * MAX_SPAN).find((x) => leadMast(x) !== null);
      if (x === undefined) continue;
      const w = v(x, CONTACT_WIRE_Y, -r + (k % 2 ? 1 : -1) * needs().power.stagger);
      leadPts.push(w);
      used.push({ x, mast: mast(ctx, x, leadMast(x)!, w) });
    }
  return leadPts;
}

/** Into the tunnel from the lead-in's first support: contact wire only (no room for the supporting wire), following the curve. */
function tunnelWire(ctx: Overhead, r: number, start: THREE.Vector3) {
  const { terrain } = ctx;
  const tunnelPts: THREE.Vector3[] = [start, v(terrain.curveStartX, CONTACT_WIRE_Y, -r)];
  const arcLen = TUNNEL_BEND * r;
  const steps = Math.max(2, Math.ceil(arcLen / curveSpan(r)));
  for (let k = 1; k <= steps; k++) {
    const phi = -Math.PI / 2 - (k / steps) * TUNNEL_BEND;
    tunnelPts.push(v(terrain.curveStartX + r * Math.cos(phi), CONTACT_WIRE_Y, r * Math.sin(phi)));
  }
  buildWire(ctx, tunnelPts, false, false);
  // Hung from the roof by a drop rod off a short beam
  const roofY = terrain.roof(r - ctx.R - (ctx.two ? ctx.two.s / 2 : 0)) - 0.05;
  for (const w of tunnelPts.slice(1)) {
    const out = v(w.x - terrain.curveStartX, 0, w.z).normalize().multiplyScalar(0.3);
    rod(ctx, v(w.x - out.x, roofY, w.z - out.z), v(w.x + out.x, roofY, w.z + out.z), 0.04, ctx.steel);
    rod(ctx, v(w.x, CONTACT_WIRE_Y, w.z), v(w.x, roofY, w.z), 0.02, ctx.steel);
  }
}

/**
 * A link's wire (the crossover's or a slip's): straight between supports along it, each as
 * far on as the wire can go without straying from its centre, then from the end ones each way to
 * a clamp on a track's wire: along whichever line keeps closest to the route's centre, so it
 * stays within reach of the pantograph.
 */
function linkWire(ctx: Overhead, xo: { pts: Pt[] }) {
  const [start, end] = [xo.pts[0], xo.pts[xo.pts.length - 1]];
  const n = xo.pts.length;
  /** The centre line at (fractional) index f along it. */
  const pointAt = (f: number): Pt => {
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
  const crossings = ctx.portals.flatMap(([a, b]) =>
    xo.pts.slice(1).flatMap((d, i) => {
      const hit = segmentsCross(a, b, xo.pts[i], d);
      return hit && hit.t > 0 && hit.t < 1 && hit.u >= 0 && hit.u < 1 ? [i + hit.u] : [];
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
  const inner = supports.map(([x, z]) => v(x, CONTACT_WIRE_Y, z));
  const [c0, c1] = [clampTo(ctx, centre, start, -1, supports[0]), clampTo(ctx, centre, end, 1, supports[supports.length - 1])];
  ctx.wires.push([[c0.q, ...inner, c1.q], true, false]);
  // (the link's wire ends there: the track's runs on both ways, the link's only to one side)
  for (const [{ q, along }, o] of [[c0, inner[0]], [c1, inner[inner.length - 1]]] as const) ctx.clamps.push([q, [along, along.clone().negate(), o.clone().sub(q).normalize()]]);
  linkMasts(ctx, supports.filter((_, k) => !carried.has(inside[k])), inner.filter((_, k) => !carried.has(inside[k])));
}

/**
 * The clamp on the wire over the track at end [ex, ez] where the best line from the link's support
 * [mx, mz] meets it, heading dir (±x); `centre` is the link's route's centre over x.
 */
function clampTo(ctx: Overhead, centre: (x: number) => number, [ex, ez]: Pt, dir: 1 | -1, [mx, mz]: Pt) {
  /** A wire's spans, as indices of their first point. */
  const spans = ([pts, closed]: [THREE.Vector3[], boolean]) => Array.from({ length: pts.length - (closed ? 0 : 1) }, (_, i) => i);
  const at = (pts: THREE.Vector3[], i: number) => [pts[i], pts[(i + 1) % pts.length]];
  const off = (w: [THREE.Vector3[], boolean]) => Math.min(...spans(w).map((i) => { const [a, b] = at(w[0], i); return distanceTo({ pts: [[a.x, a.z], [b.x, b.z]] }, ex, ez); }));
  const wire = ctx.trackWires.reduce((p, q) => (off(q) < off(p) ? q : p));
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
}

/**
 * A link's supports not under a portal (in plan, and the wire points there): each a mast beside it
 * where one can stand at the usual distance (clear of other masts and posts), else a portal.
 */
function linkMasts(ctx: Overhead, supports: Pt[], wirePts: THREE.Vector3[]) {
  const { site, R } = ctx;
  const outerR = R + (ctx.two?.s ?? 0);
  const crowded = ([x, z]: Pt) =>
    ctx.masts.some(([mx, mz]) => Math.hypot(mx - x, mz - z) < 2) || ctx.portals.some((ends) => ends.some(([px, pz]) => Math.hypot(px - x, pz - z) < 2));
  for (const [k, [mx, mz]] of supports.entries()) {
    // (square to the tracks there: to the loop's, or to the lead-ins' where they're nearer)
    const near = loopNearest(mx, mz);
    const [nx, nz] = Math.abs(near.o) < Math.min(Math.abs(mz + R), Math.abs(mz + outerR)) ? loopOut(near.d) : [0, 1];
    const [p0, p1] = [site.postOut(mx, mz, nx, nz), site.postOut(mx, mz, -nx, -nz)];
    const beside = [p0, p1].find((m) => m && Math.hypot(m[0] - mx, m[1] - mz) < MAST_OFFSET + 0.1);
    if (beside && !crowded(beside)) mast(ctx, ...beside, wirePts[k]);
    else if (p0 && p1) ctx.portals.push([p0, p1]);
  }
}

/**
 * Where two wires cross between supports they're clamped together at one point (both at the
 * contact wire's height, so a pantograph on either slides under the other); builds every clamp.
 */
function clampCrossings(ctx: Overhead) {
  const { wires, clamps } = ctx;
  const meet = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    const hit = segmentsCross([a.x, a.z], [b.x, b.z], [c.x, c.z], [d.x, d.z]);
    if (!hit) return null;
    const { t, u } = hit;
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
  for (const [c, arms] of clamps) for (const d of arms) rod(ctx, c, c.clone().addScaledVector(d, 0.2), 0.03, ctx.steel);
}

/**
 * A portal's posts and beam. The beam carries every wire passing under it, on a drop rod: a wire
 * crossing between supports gains one there.
 */
function portalSpan(ctx: Overhead, [[x0, z0], [x1, z1]]: Portal) {
  const { masts, wires } = ctx;
  post(ctx, x0, z0, x1, z1);
  post(ctx, x1, z1, x0, z0);
  rod(ctx, v(x0, POST_TOP - 0.1, z0), v(x1, POST_TOP - 0.1, z1), 0.06, ctx.steel);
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
      if (t > 0 && t < 1 && Math.abs(off) < 0.3) rod(ctx, v(p.x, CONTACT_WIRE_Y, p.z), v(p.x, POST_TOP - 0.1, p.z), 0.02, ctx.steel);
    }
  }
}

/** One mesh per material. */
function mergeParts({ parts, steel, wireMat }: Overhead): THREE.Group {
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
